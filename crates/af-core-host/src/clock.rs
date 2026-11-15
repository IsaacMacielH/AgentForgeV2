//! Reloj local y minutos de adelanto sobre UTC.

use std::mem::MaybeUninit;

/// Los minutos que el reloj local lleva de adelanto sobre UTC, ahora.
pub fn local_offset_min() -> i32 {
    if let Some(min) = std::env::var("AF_TZ_OFFSET_MIN")
        .ok()
        .and_then(|val| val.parse::<i32>().ok())
    {
        return min;
    }
    // SAFETY: GetTimeZoneInformation escribe en la memoria reservada para TIME_ZONE_INFORMATION.
    unsafe {
        use windows::Win32::System::Time::{GetTimeZoneInformation, TIME_ZONE_INFORMATION};
        let mut tzi = MaybeUninit::<TIME_ZONE_INFORMATION>::zeroed();
        let ret = GetTimeZoneInformation(tzi.as_mut_ptr());
        if ret == u32::MAX {
            return 0;
        }
        let tzi = tzi.assume_init();
        if ret == 2 {
            -(tzi.Bias + tzi.DaylightBias)
        } else {
            -(tzi.Bias + tzi.StandardBias)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn local_offset_min_reads_env_var() {
        // SAFETY: solo se ejecuta en este test para comprobar la variable de entorno.
        unsafe {
            std::env::set_var("AF_TZ_OFFSET_MIN", "90");
        }
        assert_eq!(local_offset_min(), 90);
    }
}
