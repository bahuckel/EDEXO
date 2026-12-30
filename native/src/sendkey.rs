//! Presses a key in the game for EDEXO's "Take a screenshot" bind (plan-1.4.8 item 14, electron/screenshots.cjs):
//! the game's own screenshot key (F10, Alt+F10 for high resolution), so the picture is the game's own BMP.
//!
//! Usage: edexo-sendkey <scan>[+<scan>...] (hex set-1 scan codes, held in order and let go in reverse), e.g. `44` for
//! F10, `38+44` for Alt+F10. Sent as scan codes (SendInput with KEYEVENTF_SCANCODE): the game reads keys by scan code,
//! as voice-command tools that press keys in it do. First waits (at most 1.5 s) until Ctrl, Shift, Alt and Windows
//! are up, so the keys of the bind that started it are not pressed with it. Exit code 0 when every key went out.
//!
//! Usage: edexo-sendkey watch <parent pid> <key>. Presses nothing: writes a line each time F10 goes down in the game
//! while <key> is held (electron/keyHold.cjs), so EDEXO knows which of the game's own shots is one of a plant. It asks
//! Windows for these two keys and no other, only while the game is in front. <key>: `s2D`, a set-1 scan code (the key
//! of that place on the keyboard), or `v67`, a virtual key. Ends with its parent, or when nobody reads the output.
#![windows_subsystem = "windows"]

#[cfg(windows)]
mod winproc;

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
        pub fn MapVirtualKeyW(code: u32, map: u32) -> u32;
        pub fn GetForegroundWindow() -> crate::winproc::Handle;
        pub fn GetWindowThreadProcessId(hwnd: crate::winproc::Handle, pid: *mut u32) -> u32;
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
fn down(vk: i32) -> bool {
    unsafe { win::GetAsyncKeyState(vk) as u16 & 0x8000 != 0 }
}

#[cfg(windows)]
fn modifiers_down() -> bool {
    win::MODIFIERS.iter().any(|&vk| down(vk))
}

/// `s2D` or `v67`: the virtual key to ask Windows for, by the keyboard layout in use for a scan code.
#[cfg(windows)]
fn key_code(arg: &str) -> Option<i32> {
    const MAPVK_VSC_TO_VK: u32 = 1;
    let code = u32::from_str_radix(arg.get(1..)?, 16).ok()?;
    let vk = match arg.as_bytes()[0] {
        b's' => unsafe { win::MapVirtualKeyW(code, MAPVK_VSC_TO_VK) },
        b'v' => code,
        _ => 0,
    };
    (1..=0xFE).contains(&vk).then_some(vk as i32)
}

/// A plant shot: F10 goes down (it was up a moment ago) while the key is held.
fn pressed(f10_was: &mut bool, f10: bool, key: bool) -> bool {
    !std::mem::replace(f10_was, f10) && f10 && key
}

#[cfg(windows)]
fn watch(parent: u32, key: i32) {
    use std::io::Write;
    use std::{thread::sleep, time::Duration, time::Instant};
    const VK_F10: i32 = 0x79;
    const LOOK: Duration = Duration::from_millis(400);
    let parent = winproc::Parent::new(parent);
    let mut out = std::io::stdout().lock();
    let (mut pid, mut game, mut looked) = (0u32, false, None::<Instant>);
    // A press already under way when the game comes to the front is none of the game's.
    let mut was = true;
    loop {
        if looked.map_or(true, |t| t.elapsed() >= LOOK) {
            looked = Some(Instant::now());
            if parent.gone() {
                return;
            }
            let mut front = 0u32;
            unsafe { win::GetWindowThreadProcessId(win::GetForegroundWindow(), &mut front) };
            if front != pid {
                pid = front;
                game = winproc::process_name(pid).eq_ignore_ascii_case("EliteDangerous64");
            }
        }
        if !game {
            was = true;
            sleep(LOOK);
            continue;
        }
        if pressed(&mut was, down(VK_F10), down(key)) && out.write_all(b"held\n").and_then(|_| out.flush()).is_err() {
            return;
        }
        // Shorter than any press.
        sleep(Duration::from_millis(15));
    }
}

fn parse(arg: &str) -> Option<Vec<u16>> {
    let keys: Option<Vec<u16>> = arg.split('+').map(|k| u16::from_str_radix(k.trim(), 16).ok().filter(|&v| v != 0)).collect();
    keys.filter(|k| !k.is_empty() && k.len() <= 4)
}

#[cfg(windows)]
fn main() {
    use std::{thread::sleep, time::Duration};
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.first().map(String::as_str) == Some("watch") {
        let parent = args.get(1).and_then(|a| a.parse().ok()).unwrap_or(0);
        let Some(key) = args.get(2).and_then(|a| key_code(a)) else {
            std::process::exit(2);
        };
        return watch(parent, key);
    }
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

    #[test]
    fn one_line_a_press() {
        let mut was = true; // down as the game comes to the front: not pressed in it
        let looks = [(true, true), (false, true), (true, true), (true, true), (false, true), (true, false), (true, true), (false, false)];
        let told: Vec<bool> = looks.iter().map(|&(f10, key)| super::pressed(&mut was, f10, key)).collect();
        assert_eq!(told, [false, false, true, false, false, false, false, false]);
    }

    #[cfg(windows)]
    #[test]
    fn held_key() {
        use super::key_code;
        assert_eq!(key_code("s39"), Some(0x20)); // the space bar, the same on every layout
        assert_eq!(key_code("v67"), Some(0x67));
        for bad in ["", "s", "x2D", "szz", "v0", "v1FF", "watch"] {
            assert_eq!(key_code(bad), None, "{bad}");
        }
    }
}
