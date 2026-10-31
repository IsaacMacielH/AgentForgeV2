//! El named pipe del núcleo: solo locale y solo para el usuario actual.

use std::ffi::c_void;
use std::io;

use tokio::net::windows::named_pipe::{NamedPipeServer, ServerOptions};
use windows::Win32::Foundation::{HLOCAL, LocalFree};
use windows::Win32::Security::Authorization::{
    ConvertStringSecurityDescriptorToSecurityDescriptorW, SDDL_REVISION_1,
};
use windows::Win32::Security::{PSECURITY_DESCRIPTOR, SECURITY_ATTRIBUTES};
use windows::core::w;

/// Crea una instancia del pipe. La primera falla si ya existe, y así solo hay un núcleo.
pub fn create(name: &str, first: bool) -> io::Result<NamedPipeServer> {
    let mut descriptor = PSECURITY_DESCRIPTOR::default();
    // SAFETY: la cadena es válida y terminada en cero, y `descriptor` vive durante la llamada. El
    // descriptor que escribe se libera abajo. La DACL protegida da acceso solo al dueño del objeto.
    unsafe {
        ConvertStringSecurityDescriptorToSecurityDescriptorW(
            w!("D:P(A;;GA;;;OW)"),
            SDDL_REVISION_1,
            &mut descriptor,
            None,
        )
    }
    .map_err(io::Error::other)?;
    let mut attributes = SECURITY_ATTRIBUTES {
        nLength: size_of::<SECURITY_ATTRIBUTES>() as u32,
        lpSecurityDescriptor: descriptor.0,
        bInheritHandle: false.into(),
    };
    let mut options = ServerOptions::new();
    options
        .first_pipe_instance(first)
        .reject_remote_clients(true);
    // SAFETY: `attributes` apunta a una estructura válida, con un descriptor vivo hasta el `LocalFree`.
    let server = unsafe {
        options.create_with_security_attributes_raw(
            name,
            std::ptr::from_mut(&mut attributes).cast::<c_void>(),
        )
    };
    // SAFETY: el descriptor lo reservó la conversión de arriba y ya no se usa.
    unsafe { LocalFree(Some(HLOCAL(descriptor.0))) };
    server
}

#[cfg(test)]
mod tests {
    use std::os::windows::io::AsRawHandle;

    use windows::Win32::Foundation::HANDLE;
    use windows::Win32::Security::Authorization::{
        ConvertSecurityDescriptorToStringSecurityDescriptorW, GetSecurityInfo, SE_KERNEL_OBJECT,
    };
    use windows::Win32::Security::DACL_SECURITY_INFORMATION;
    use windows::core::PWSTR;

    use super::*;

    fn dacl(server: &NamedPipeServer) -> String {
        let mut descriptor = PSECURITY_DESCRIPTOR::default();
        let mut text = PWSTR::null();
        // SAFETY: el handle está vivo, y los punteros de salida son locales. Lo reservado se libera.
        unsafe {
            GetSecurityInfo(
                HANDLE(server.as_raw_handle()),
                SE_KERNEL_OBJECT,
                DACL_SECURITY_INFORMATION,
                None,
                None,
                None,
                None,
                Some(&mut descriptor),
            )
            .ok()
            .unwrap();
            ConvertSecurityDescriptorToStringSecurityDescriptorW(
                descriptor,
                SDDL_REVISION_1,
                DACL_SECURITY_INFORMATION,
                &mut text,
                None,
            )
            .unwrap();
            let result = text.to_string().unwrap();
            LocalFree(Some(HLOCAL(text.0.cast())));
            LocalFree(Some(HLOCAL(descriptor.0)));
            result
        }
    }

    #[tokio::test]
    async fn only_the_owner_has_access_and_the_first_instance_is_unique() {
        let name = format!(r"\\.\pipe\af-test-{}", std::process::id());
        let server = create(&name, true).unwrap();
        let dacl = dacl(&server);
        assert!(dacl.starts_with("D:P"), "{dacl}");
        assert!(dacl.contains(";;;OW)"), "{dacl}");
        assert_eq!(dacl.matches("(A;").count(), 1, "{dacl}");

        assert!(create(&name, true).is_err());
        assert!(create(&name, false).is_ok());
    }
}
