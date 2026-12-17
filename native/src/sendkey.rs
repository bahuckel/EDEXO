//! Presses a key in the game for EDEXO's "Take a screenshot" bind (plan-1.4.8 item 14, electron/screenshots.cjs):
//! the game's own screenshot key (F10, Alt+F10 for high resolution), so the picture is the game's own BMP.
//!
//! Usage: edexo-sendkey <scan>[+<scan>...] (hex set-1 scan codes, held in order and let go in reverse), e.g. `44` for
//! F10, `38+44` for Alt+F10. Sent as scan codes (SendInput with KEYEVENTF_SCANCODE): the game reads keys by scan code,
//! as voice-command tools that press keys in it do. First waits (at most 1.5 s) until Ctrl, Shift, Alt and Windows
//! are up, so the keys of the bind that started it are not pressed with it. Exit code 0 when every key went out.
#![windows_subsystem = "windows"]

#[cfg(windows)]
mod win {
    #[repr(C)]
    #[derive(Clone, Copy)]
    pub struct KeybdInput {
        pub vk: u16,
        pub scan: u16,
        pub flags: u32,
        pub time: u32,
        pub extra: usize,
    }

    /// INPUT's union is as large as MOUSEINPUT (32 bytes on x64); only the keyboard member is used.
    #[repr(C)]
    pub union InputUnion {
        pub ki: KeybdInput,
        pub _size: [u64; 4],
    }

    #[repr(C)]
    pub struct Input {
        pub kind: u32,
        pub u: InputUnion,
    }

    pub const INPUT_KEYBOARD: u32 = 1;
    pub const KEYEVENTF_KEYUP: u32 = 0x0002;
    pub const KEYEVENTF_SCANCODE: u32 = 0x0008;
    pub const KEYEVENTF_EXTENDEDKEY: u32 = 0x0001;
    /// VK_SHIFT, VK_CONTROL, VK_MENU (Alt), VK_LWIN, VK_RWIN
    pub const MODIFIERS: [i32; 5] = [0x10, 0x11, 0x12, 0x5B, 0x5C];

    #[link(name = "user32")]
    extern "system" {
        pub fn SendInput(count: u32, inputs: *const Input, size: i32) -> u32;
        pub fn GetAsyncKeyState(vk: i32) -> i16;
    }
}

#[cfg(windows)]
fn send(scan: u16, up: bool) -> bool {
    use win::*;
    // An extended key (E0 prefix, e.g. E01D right Ctrl) is given as E0xx.
    let (code, ext) = if scan & 0xFF00 == 0xE000 { (scan & 0xFF, KEYEVENTF_EXTENDEDKEY) } else { (scan, 0) };
    let input = Input {
        kind: INPUT_KEYBOARD,
        u: InputUnion {
            ki: KeybdInput { vk: 0, scan: code, flags: KEYEVENTF_SCANCODE | ext | if up { KEYEVENTF_KEYUP } else { 0 }, time: 0, extra: 0 },
        },
    };
    unsafe { SendInput(1, &input, std::mem::size_of::<Input>() as i32) == 1 }
}

#[cfg(windows)]
fn modifiers_down() -> bool {
    win::MODIFIERS.iter().any(|&vk| unsafe { win::GetAsyncKeyState(vk) } as u16 & 0x8000 != 0)
}

fn parse(arg: &str) -> Option<Vec<u16>> {
    let keys: Option<Vec<u16>> = arg.split('+').map(|k| u16::from_str_radix(k.trim(), 16).ok().filter(|&v| v != 0)).collect();
    keys.filter(|k| !k.is_empty() && k.len() <= 4)
}

#[cfg(windows)]
fn main() {
    use std::{thread::sleep, time::Duration};
    let Some(keys) = std::env::args().nth(1).as_deref().and_then(parse) else {
        std::process::exit(2);
    };
    for _ in 0..30 {
        if !modifiers_down() {
            break;
        }
        sleep(Duration::from_millis(50));
    }
    let mut ok = true;
    for &k in &keys {
        ok &= send(k, false);
        sleep(Duration::from_millis(30));
    }
    // Held long enough for a game that looks at the keyboard once a frame.
    sleep(Duration::from_millis(90));
    for &k in keys.iter().rev() {
        ok &= send(k, true);
        sleep(Duration::from_millis(30));
    }
    std::process::exit(if ok { 0 } else { 1 });
}

#[cfg(not(windows))]
fn main() {
    std::process::exit(if std::env::args().nth(1).as_deref().and_then(parse).is_some() { 1 } else { 2 });
}

#[cfg(test)]
mod tests {
    use super::parse;

    #[test]
    fn keys() {
        assert_eq!(parse("44"), Some(vec![0x44]));
        assert_eq!(parse("38+44"), Some(vec![0x38, 0x44]));
        assert_eq!(parse("E01D+44"), Some(vec![0xE01D, 0x44]));
        assert_eq!(parse(""), None);
        assert_eq!(parse("zz"), None);
        assert_eq!(parse("0"), None);
    }
}
