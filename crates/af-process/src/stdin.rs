//! La tarea que escribe en el stdin del proceso.
//!
//! Los [`StdinSender`] mandan [`StdinMsg`] por un canal acotado y una única tarea los escribe, en
//! orden, en el pipe. Así un proceso que no lee frena a quien escribe (el canal se llena) en lugar de
//! acumular memoria, y la escritura bloqueante nunca ocupa a quien llama.

use tokio::io::{AsyncWrite, AsyncWriteExt};
use tokio::process::ChildStdin;
use tokio::sync::mpsc;
use tokio::task::AbortHandle;

use crate::handle::{StdinMsg, StdinSender};

/// Cuántos mensajes caben en cola antes de que `write` espere.
const CHANNEL_CAPACITY: usize = 64;

/// Aborta una tarea al soltarse. Soltar un `JoinHandle` de tokio no la detiene.
pub(crate) struct AbortOnDrop(AbortHandle);

impl Drop for AbortOnDrop {
    fn drop(&mut self) {
        self.0.abort();
    }
}

/// Lanza la tarea escritora sobre el stdin del hijo y devuelve el sender para escribirle.
///
/// Al soltar la guarda se aborta la tarea: el proceso ya terminó y no hay nadie al otro lado. Con ella
/// desaparece el receptor del canal y los siguientes `write` devuelven
/// [`ProcessError::StdinClosed`](crate::ProcessError::StdinClosed).
pub(crate) fn spawn_writer(pipe: ChildStdin) -> (StdinSender, AbortOnDrop) {
    let (messages_tx, messages_rx) = mpsc::channel(CHANNEL_CAPACITY);
    let task = tokio::spawn(write_loop(pipe, messages_rx));
    (
        StdinSender::new(messages_tx),
        AbortOnDrop(task.abort_handle()),
    )
}

/// Escribe en `pipe` lo que llega por `messages`, hasta un `Close`, hasta que se sueltan todos los
/// senders o hasta que falla una escritura (el proceso cerró su stdin).
///
/// Al salir se sueltan `pipe`, que cierra el extremo de escritura (el proceso ve el fin de su stdin), y
/// `messages`, que hace que los senders vean el stdin cerrado.
async fn write_loop<W: AsyncWrite + Unpin>(mut pipe: W, mut messages: mpsc::Receiver<StdinMsg>) {
    while let Some(message) = messages.recv().await {
        match message {
            StdinMsg::Write(bytes) => {
                if pipe.write_all(&bytes).await.is_err() || pipe.flush().await.is_err() {
                    tracing::debug!("writing to the process stdin failed: treating it as closed");
                    break;
                }
            }
            StdinMsg::Close => break,
        }
    }
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use tokio::io::{AsyncReadExt, duplex};

    use super::*;
    use crate::ProcessError;

    /// El sender, la tarea escritora sobre un pipe en memoria y el otro extremo del pipe.
    fn writer(pipe_bytes: usize) -> (StdinSender, tokio::io::DuplexStream, AbortOnDrop) {
        let (ours, theirs) = duplex(pipe_bytes);
        let (messages_tx, messages_rx) = mpsc::channel(CHANNEL_CAPACITY);
        let task = tokio::spawn(write_loop(ours, messages_rx));
        (
            StdinSender::new(messages_tx),
            theirs,
            AbortOnDrop(task.abort_handle()),
        )
    }

    async fn read_to_end(mut pipe: tokio::io::DuplexStream) -> Vec<u8> {
        let mut received = Vec::new();
        tokio::time::timeout(Duration::from_secs(5), pipe.read_to_end(&mut received))
            .await
            .expect("the pipe is closed in time")
            .expect("read the pipe");
        received
    }

    #[tokio::test]
    async fn writes_arrive_in_order_and_close_ends_the_pipe() {
        let (sender, pipe, _guard) = writer(1024);
        sender.write("one\n").await.expect("open");
        sender.write(b"two\n".to_vec()).await.expect("open");
        sender.write(vec![0, 255, 10]).await.expect("open");
        sender.close().await;
        assert_eq!(read_to_end(pipe).await, b"one\ntwo\n\x00\xff\n");
    }

    #[tokio::test]
    async fn the_pipe_closes_when_every_sender_is_dropped() {
        let (sender, pipe, _guard) = writer(1024);
        let clone = sender.clone();
        sender.write("a").await.expect("open");
        drop(sender);
        clone
            .write("b")
            .await
            .expect("still open: a sender remains");
        drop(clone);
        assert_eq!(read_to_end(pipe).await, b"ab");
    }

    #[tokio::test]
    async fn writing_after_close_reports_a_closed_stdin() {
        let (sender, pipe, _guard) = writer(1024);
        sender.close().await;
        // El pipe se cierra cuando la tarea escritora procesa el `Close`: es la señal de que ya terminó.
        assert!(read_to_end(pipe).await.is_empty());
        let error = sender.write("late").await.expect_err("closed");
        assert!(matches!(error, ProcessError::StdinClosed));
        sender.close().await; // cerrar otra vez no hace nada
    }

    #[tokio::test]
    async fn a_pipe_the_peer_closed_turns_into_a_closed_stdin() {
        let (sender, pipe, _guard) = writer(1024);
        drop(pipe); // el proceso cerró su stdin
        // La primera escritura puede quedar en cola; la tarea descubre el error al escribirla.
        let _ = sender.write("x").await;
        let closed = tokio::time::timeout(Duration::from_secs(5), async {
            loop {
                if sender.write("y").await.is_err() {
                    return;
                }
                tokio::task::yield_now().await;
            }
        })
        .await;
        assert!(closed.is_ok(), "the stdin was never reported as closed");
    }

    #[tokio::test]
    async fn a_process_that_does_not_read_holds_back_the_writer() {
        // Un pipe de 4 bytes en el que nadie lee: la tarea escritora se queda esperando con un mensaje y
        // el canal se llena, así que `write` acaba esperando en lugar de acumular memoria.
        let (sender, _pipe, _guard) = writer(4);
        let mut queued = 0;
        let outcome = loop {
            let write = sender.write(vec![b'x'; 16]);
            match tokio::time::timeout(Duration::from_millis(100), write).await {
                Ok(result) => {
                    result.expect("open");
                    queued += 1;
                    assert!(queued <= CHANNEL_CAPACITY + 2, "the queue is not bounded");
                }
                Err(_) => break queued,
            }
        };
        assert!(
            outcome >= CHANNEL_CAPACITY,
            "only {outcome} writes fit before waiting"
        );
    }

    #[tokio::test]
    async fn dropping_the_guard_stops_the_writer_and_closes_the_stdin() {
        let (sender, _pipe, guard) = writer(1024);
        drop(guard);
        let closed = tokio::time::timeout(Duration::from_secs(5), async {
            loop {
                if sender.write("y").await.is_err() {
                    return;
                }
                tokio::task::yield_now().await;
            }
        })
        .await;
        assert!(closed.is_ok(), "the writer kept running");
    }
}
