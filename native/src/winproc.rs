//! The program that owns a process id, for the helpers that follow the window in front.
use std::ffi::c_void;

pub type Handle = *mut c_void;

const PROCESS_QUERY_LIMITED_INFORMATION: u32 = 0x1000;

#[link(name = "kernel32")]
extern "system" {
    pub fn OpenProcess(access: u32, inherit: i32, pid: u32) -> Handle;
    fn QueryFullProcessImageNameW(process: Handle, flags: u32, name: *mut u16, size: *mut u32) -> i32;
    fn WaitForSingleObject(handle: Handle, ms: u32) -> u32;
    fn CloseHandle(handle: Handle) -> i32;
}

/// The program's file name without ".exe", as PowerShell's ProcessName gave it; "" when it cannot be read.
pub fn process_name(pid: u32) -> String {
    if pid == 0 {
        return String::new();
    }
    unsafe {
        let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if h.is_null() {
            return String::new();
        }
        let mut buf = [0u16; 1024];
        let mut len = buf.len() as u32;
        let ok = QueryFullProcessImageNameW(h, 0, buf.as_mut_ptr(), &mut len);
        CloseHandle(h);
        if ok == 0 {
            return String::new();
        }
        let path = String::from_utf16_lossy(&buf[..len as usize]);
        let file = path.rsplit(['\\', '/']).next().unwrap_or("");
        match file.len().checked_sub(4) {
            Some(n) if file[n..].eq_ignore_ascii_case(".exe") => file[..n].to_string(),
            _ => file.to_string(),
        }
    }
}

/// The app that started a helper: when it is gone (crashed, ended in Task Manager), so is the helper.
pub struct Parent(Handle);

impl Parent {
    pub fn new(pid: u32) -> Self {
        const SYNCHRONIZE: u32 = 0x0010_0000;
        Parent(if pid != 0 { unsafe { OpenProcess(SYNCHRONIZE, 0, pid) } } else { std::ptr::null_mut() })
    }
    pub fn gone(&self) -> bool {
        const WAIT_OBJECT_0: u32 = 0;
        !self.0.is_null() && unsafe { WaitForSingleObject(self.0, 0) } == WAIT_OBJECT_0
    }
}
