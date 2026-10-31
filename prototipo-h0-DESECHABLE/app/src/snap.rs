//! Fondo de sistema de la ventana. El intento de Snap Layouts de la ficha H0-07 no dio
//! el menú (ver README del prototipo) y se retiró, como pide la ficha.

use std::ffi::c_void;

use windows::Win32::Foundation::HWND;
use windows::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_SYSTEMBACKDROP_TYPE};

/// DWMWA_SYSTEMBACKDROP_TYPE: 2 es Mica (DWMSBT_MAINWINDOW).
pub fn backdrop_type(hwnd: *mut c_void) -> windows::core::Result<i32> {
    let mut value = 0i32;
    unsafe {
        DwmGetWindowAttribute(HWND(hwnd), DWMWA_SYSTEMBACKDROP_TYPE, &mut value as *mut i32 as *mut c_void, 4)?;
    }
    Ok(value)
}
