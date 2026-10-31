//! Framing de la salida: de un flujo de bytes a líneas con un límite de tamaño.
//!
//! [`LineFramer`] lee un pipe y entrega una [`Frame`] por línea: la línea sin su terminador o, si
//! supera `max_line_bytes`, un aviso de que se descartó. Una línea demasiado larga **no se guarda**:
//! se cuenta y se tira hasta su `\n`, así que la memoria que ocupa el framer no pasa de
//! `max_line_bytes` (más uno, véase abajo) por muy grande que sea la línea.
//!
//! Las reglas, que fijan los tests de este módulo y el de propiedades:
//!
//! - El terminador es `\n`, o `\r\n`: se quita el `\r` que precede al `\n`. Un `\r` suelto, en medio de
//!   la línea o al final del flujo (sin `\n` detrás), forma parte de la línea.
//! - El límite cuenta los bytes de la línea **sin** terminador: una línea de exactamente
//!   `max_line_bytes` cabe, con `\n` o con `\r\n`.
//! - Una línea sin `\n` al final del flujo se entrega igual (el proceso pudo salir sin terminarla).
//! - Una línea vacía es una línea vacía. El final del flujo justo tras un `\n` no añade ninguna.
//! - Los bytes pasan tal cual: el framer no decodifica nada.

use std::io;

use tokio::io::{AsyncBufReadExt, AsyncRead, BufReader};

use crate::event::Line;

/// El tamaño del búfer de lectura de cada pipe.
const READ_BUFFER_BYTES: usize = 64 * 1024;

/// Lo que sale del framer.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum Frame {
    /// Una línea completa, sin su terminador.
    Line(Line),
    /// Una línea que superó el límite y se descartó entera.
    TooLong {
        /// Cuántos bytes tenía, sin contar el terminador.
        bytes: u64,
    },
}

/// Parte un flujo de bytes en líneas, con un límite de tamaño por línea.
pub(crate) struct LineFramer<R> {
    reader: BufReader<R>,
    line: LineBuf,
}

impl<R: AsyncRead + Unpin> LineFramer<R> {
    /// Un framer sobre `reader` que descarta las líneas de más de `max_line_bytes`.
    pub(crate) fn new(reader: R, max_line_bytes: usize) -> Self {
        Self::with_buffer_capacity(reader, max_line_bytes, READ_BUFFER_BYTES)
    }

    /// Como [`new`](Self::new), con el tamaño del búfer de lectura a elegir (los tests lo usan para
    /// cortar las líneas en cualquier punto).
    fn with_buffer_capacity(reader: R, max_line_bytes: usize, buffer_bytes: usize) -> Self {
        Self {
            reader: BufReader::with_capacity(buffer_bytes, reader),
            line: LineBuf::new(max_line_bytes),
        }
    }

    /// La siguiente línea, o `None` al terminar el flujo.
    ///
    /// Es seguro cancelar la espera (por ejemplo, dentro de un `select!`): lo que ya se leyó de una
    /// línea a medias se conserva para la siguiente llamada.
    ///
    /// # Errors
    ///
    /// El error de lectura del flujo. Lo que hubiera de una línea sin terminar se pierde.
    pub(crate) async fn next_frame(&mut self) -> io::Result<Option<Frame>> {
        loop {
            let chunk = self.reader.fill_buf().await?;
            if chunk.is_empty() {
                return Ok(self.line.finish(false));
            }
            match chunk.iter().position(|&byte| byte == b'\n') {
                Some(end) => {
                    self.line.push(&chunk[..end]);
                    self.reader.consume(end + 1);
                    return Ok(self.line.finish(true));
                }
                None => {
                    let read = chunk.len();
                    self.line.push(chunk);
                    self.reader.consume(read);
                }
            }
        }
    }
}

/// La línea que se está leyendo.
struct LineBuf {
    /// El límite del llamador: una línea de más bytes (sin terminador) se descarta.
    max: u64,
    /// Los bytes de la línea hasta ahora. Vacío mientras se descarta.
    bytes: Vec<u8>,
    /// Cuántos bytes lleva la línea, se guarden o no. Cuenta un `\r` final, que aún no se sabe si es
    /// del terminador.
    len: u64,
    /// ¿Se está descartando la línea, por haber superado el límite?
    discarding: bool,
    /// ¿Era `\r` el último byte visto de la línea que se descarta? Si lo era y la línea termina con `\n`,
    /// ese byte es del terminador y no cuenta.
    discarded_ends_in_cr: bool,
}

impl LineBuf {
    fn new(max_line_bytes: usize) -> Self {
        Self {
            max: max_line_bytes as u64,
            bytes: Vec::new(),
            len: 0,
            discarding: false,
            discarded_ends_in_cr: false,
        }
    }

    /// Añade a la línea los bytes `part`, que no contienen ningún `\n`.
    fn push(&mut self, part: &[u8]) {
        let Some(&last) = part.last() else {
            return;
        };
        self.len += part.len() as u64;
        if self.discarding {
            self.discarded_ends_in_cr = last == b'\r';
            return;
        }
        // Se guardan hasta `max + 1` bytes: el último puede ser el `\r` de un terminador `\r\n`, que no
        // cuenta para el límite. Más allá, la línea no puede caber y se deja de guardar.
        if self.len > self.max.saturating_add(1) {
            self.discarding = true;
            self.discarded_ends_in_cr = last == b'\r';
            self.bytes = Vec::new(); // suelta la memoria, no solo la vacía
        } else {
            self.reserve_for(part.len());
            self.bytes.extend_from_slice(part);
        }
    }

    /// Hace sitio para `extra` bytes más sin pasar de lo que la línea puede llegar a ocupar (`max + 1`):
    /// el crecimiento por duplicación de un `Vec` reservaría casi el doble en el último tramo, y con el
    /// límite por defecto (16 MiB) serían otros 16 MiB sin usar.
    fn reserve_for(&mut self, extra: usize) {
        let needed = self.bytes.len() + extra;
        if needed <= self.bytes.capacity() {
            return;
        }
        let ceiling = usize::try_from(self.max.saturating_add(1)).unwrap_or(usize::MAX);
        let wanted = self
            .bytes
            .capacity()
            .saturating_mul(2)
            .max(needed)
            .min(ceiling);
        self.bytes.reserve_exact(wanted - self.bytes.len());
    }

    /// Termina la línea. `terminated` es `true` si acaba en `\n` y `false` si es el final del flujo.
    /// Devuelve lo que hay que entregar y deja el búfer listo para la línea siguiente.
    fn finish(&mut self, terminated: bool) -> Option<Frame> {
        let len = std::mem::take(&mut self.len);
        if std::mem::take(&mut self.discarding) {
            let in_terminator = terminated && std::mem::take(&mut self.discarded_ends_in_cr);
            return Some(Frame::TooLong {
                bytes: len - u64::from(in_terminator),
            });
        }
        let mut bytes = std::mem::take(&mut self.bytes);
        if terminated && bytes.last() == Some(&b'\r') {
            bytes.pop();
        }
        if bytes.len() as u64 > self.max {
            return Some(Frame::TooLong {
                bytes: bytes.len() as u64,
            });
        }
        if !terminated && bytes.is_empty() {
            return None; // el flujo terminó justo después de un `\n`
        }
        Some(Frame::Line(Line::new(bytes)))
    }
}

#[cfg(test)]
mod tests {
    use std::pin::Pin;
    use std::task::{Context, Poll};

    use proptest::prelude::*;
    use tokio::io::ReadBuf;

    use super::*;

    /// Lo que entrega el framer, sin envolver: `Ok(bytes)` es una línea y `Err(n)` una de `n` bytes
    /// descartada. Así los fallos muestran el contenido, que el `Debug` de `Line` oculta.
    type Shown = Result<Vec<u8>, u64>;

    fn shown(frame: Frame) -> Shown {
        match frame {
            Frame::Line(line) => Ok(line.into_bytes()),
            Frame::TooLong { bytes } => Err(bytes),
        }
    }

    fn block_on<T>(future: impl Future<Output = T>) -> T {
        tokio::runtime::Builder::new_current_thread()
            .build()
            .expect("build a runtime")
            .block_on(future)
    }

    /// Todas las líneas de `data`, con un búfer de lectura de `buffer` bytes.
    async fn frames_with_buffer(data: &[u8], max: usize, buffer: usize) -> Vec<Shown> {
        let mut framer = LineFramer::with_buffer_capacity(data, max, buffer);
        let mut frames = Vec::new();
        while let Some(frame) = framer.next_frame().await.expect("reading a slice") {
            frames.push(shown(frame));
        }
        frames
    }

    fn frames(data: &[u8], max: usize) -> Vec<Shown> {
        block_on(frames_with_buffer(data, max, READ_BUFFER_BYTES))
    }

    fn line(text: &str) -> Shown {
        Ok(text.as_bytes().to_vec())
    }

    #[test]
    fn splits_on_newline_and_keeps_the_order() {
        assert_eq!(
            frames(b"one\ntwo\nthree\n", 100),
            [line("one"), line("two"), line("three")]
        );
    }

    #[test]
    fn strips_the_carriage_return_of_a_crlf_terminator_only() {
        assert_eq!(
            frames(b"a\r\nb\rc\r\r\nd\n", 100),
            [line("a"), line("b\rc\r"), line("d")]
        );
    }

    #[test]
    fn an_unterminated_last_line_is_delivered_as_is() {
        assert_eq!(frames(b"one\ntwo", 100), [line("one"), line("two")]);
        // Sin `\n` no hay terminador que quitar: el `\r` final es de la línea.
        assert_eq!(frames(b"one\ntwo\r", 100), [line("one"), line("two\r")]);
    }

    #[test]
    fn empty_lines_are_lines_and_the_end_after_a_newline_is_not() {
        assert_eq!(frames(b"", 100), Vec::<Shown>::new());
        assert_eq!(frames(b"\n", 100), [line("")]);
        assert_eq!(frames(b"\r\n", 100), [line("")]);
        assert_eq!(
            frames(b"a\n\n\nb\n", 100),
            [line("a"), line(""), line(""), line("b")]
        );
    }

    #[test]
    fn bytes_pass_through_untouched_even_when_not_utf8() {
        let data = b"\xff\xfe ok \x00\x80\n\xc3\x28\n";
        assert_eq!(
            frames(data, 100),
            [
                Ok(b"\xff\xfe ok \x00\x80".to_vec()),
                Ok(b"\xc3\x28".to_vec())
            ]
        );
    }

    #[test]
    fn the_limit_counts_the_line_without_its_terminator() {
        // Cabe exactamente, con `\n` y con `\r\n`; uno más ya no.
        assert_eq!(frames(b"abcd\n", 4), [line("abcd")]);
        assert_eq!(frames(b"abcd\r\n", 4), [line("abcd")]);
        assert_eq!(frames(b"abcde\n", 4), [Err(5)]);
        assert_eq!(frames(b"abcde\r\n", 4), [Err(5)]);
        // Con el límite justo, un `\r` que no es terminador sí cuenta.
        assert_eq!(frames(b"abcd\r", 4), [Err(5)]);
    }

    #[test]
    fn a_too_long_line_is_reported_in_its_place_and_the_next_ones_survive() {
        let mut data = b"short\n".to_vec();
        data.extend(std::iter::repeat_n(b'x', 10_000));
        data.extend_from_slice(b"\nafter\n");
        assert_eq!(
            frames(&data, 100),
            [line("short"), Err(10_000), line("after")]
        );
    }

    #[test]
    fn a_too_long_line_at_the_end_of_the_stream_is_reported_too() {
        let data = vec![b'x'; 300];
        assert_eq!(frames(&data, 100), [Err(300)]);
    }

    #[test]
    fn a_zero_limit_only_lets_empty_lines_through() {
        assert_eq!(
            frames(b"\na\n\r\nbc\n", 0),
            [line(""), Err(1), line(""), Err(2)]
        );
    }

    #[test]
    fn the_limit_can_be_the_largest_usize() {
        assert_eq!(frames(b"a\nb\n", usize::MAX), [line("a"), line("b")]);
    }

    #[test]
    fn a_line_is_the_same_however_the_stream_is_chunked() {
        let mut data = b"head\r\n".to_vec();
        data.extend(std::iter::repeat_n(b'y', 50));
        data.extend_from_slice(b"\r\ntail\n");
        let expected = frames(&data, 20);
        assert_eq!(expected, [line("head"), Err(50), line("tail")]);
        for buffer in 1..=data.len() + 1 {
            assert_eq!(
                block_on(frames_with_buffer(&data, 20, buffer)),
                expected,
                "buffer of {buffer} bytes"
            );
        }
    }

    #[test]
    fn a_huge_discarded_line_does_not_keep_its_memory() {
        let mut framer = LineFramer::with_buffer_capacity(&b"ignored"[..], 4, READ_BUFFER_BYTES);
        framer.line.push(&[b'z'; 1000]);
        assert!(framer.line.discarding);
        assert_eq!(framer.line.bytes.capacity(), 0);
    }

    #[test]
    fn a_line_never_reserves_more_than_the_limit_plus_one() {
        let mut framer = LineFramer::with_buffer_capacity(&b""[..], 1000, READ_BUFFER_BYTES);
        for _ in 0..143 {
            framer.line.push(&[b'a'; 7]);
            assert!(
                framer.line.bytes.capacity() <= 1001,
                "{}",
                framer.line.bytes.capacity()
            );
        }
        assert_eq!(framer.line.bytes.len(), 1001);
        assert!(!framer.line.discarding);
        framer.line.push(b"a");
        assert!(framer.line.discarding);
    }

    /// Un lector que entrega los bytes en trozos de `chunk` bytes y después falla.
    struct FailsAfter {
        data: Vec<u8>,
        chunk: usize,
    }

    impl AsyncRead for FailsAfter {
        fn poll_read(
            mut self: Pin<&mut Self>,
            _cx: &mut Context<'_>,
            buf: &mut ReadBuf<'_>,
        ) -> Poll<io::Result<()>> {
            if self.data.is_empty() {
                return Poll::Ready(Err(io::Error::other("the pipe broke")));
            }
            let n = self.chunk.min(self.data.len()).min(buf.remaining());
            let taken: Vec<u8> = self.data.drain(..n).collect();
            buf.put_slice(&taken);
            Poll::Ready(Ok(()))
        }
    }

    #[test]
    fn a_read_error_is_reported_after_the_lines_before_it() {
        block_on(async {
            let reader = FailsAfter {
                data: b"one\ntwo\npartial".to_vec(),
                chunk: 5,
            };
            let mut framer = LineFramer::new(reader, 100);
            let first = framer.next_frame().await.expect("first").map(shown);
            assert_eq!(first, Some(line("one")));
            let second = framer.next_frame().await.expect("second").map(shown);
            assert_eq!(second, Some(line("two")));
            let error = framer.next_frame().await.expect_err("the pipe broke");
            assert_eq!(error.to_string(), "the pipe broke");
        });
    }

    /// El modelo de referencia: lo que debe entregar cualquier framer correcto.
    fn model(data: &[u8], max: usize) -> Vec<Shown> {
        let mut pieces: Vec<&[u8]> = data.split(|&byte| byte == b'\n').collect();
        // Lo que hay tras el último `\n` no tiene terminador (y si está vacío, no es una línea).
        let unterminated = pieces.pop().unwrap_or_default();
        let mut expected: Vec<Shown> = pieces
            .into_iter()
            .map(|piece| piece.strip_suffix(b"\r").unwrap_or(piece))
            .map(|content| decide(content, max))
            .collect();
        if !unterminated.is_empty() {
            expected.push(decide(unterminated, max));
        }
        expected
    }

    fn decide(content: &[u8], max: usize) -> Shown {
        if content.len() > max {
            Err(content.len() as u64)
        } else {
            Ok(content.to_vec())
        }
    }

    proptest! {
        #[test]
        fn framing_matches_the_model_for_any_bytes_limit_and_chunking(
            // Un alfabeto pequeño hace que los `\n` y `\r` aparezcan a menudo.
            data in proptest::collection::vec(
                prop_oneof![Just(b'\n'), Just(b'\r'), Just(b'a'), Just(b'b'), any::<u8>()],
                0..300,
            ),
            max in 0usize..40,
            buffer in 1usize..64,
        ) {
            prop_assert_eq!(
                block_on(frames_with_buffer(&data, max, buffer)),
                model(&data, max)
            );
        }
    }
}
