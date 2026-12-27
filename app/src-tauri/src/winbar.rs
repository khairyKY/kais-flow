use std::cell::{Cell, RefCell};
use std::mem::size_of;

use tauri::{AppHandle, Manager, WebviewWindow, Window};
use windows::{
    core::{w, PCWSTR},
    Win32::{
        Foundation::{HINSTANCE, HWND, LPARAM, LRESULT, POINT, RECT, WPARAM},
        Graphics::Dwm::{DwmSetWindowAttribute, DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_ROUND},
        System::LibraryLoader::GetModuleHandleW,
        UI::{
            Input::KeyboardAndMouse::{
                GetCapture, ReleaseCapture, SetCapture, TrackMouseEvent, TME_LEAVE, TME_NONCLIENT,
                TRACKMOUSEEVENT,
            },
            WindowsAndMessaging::*,
        },
    },
};

use crate::tray::call_main;

const CLASS: PCWSTR = w!("KaisFlowMaximizeHitTarget");
const POINTER_UPDATE: u32 = WM_APP + 1;

thread_local! {
    // All HWND access is on the UI thread. Never hold a borrow across a Win32 or Tauri call.
    static OVERLAY: RefCell<Option<Overlay>> = const { RefCell::new(None) };
    static LAST_MAXIMIZED: Cell<Option<bool>> = const { Cell::new(None) };
    static REGISTERED: Cell<bool> = const { Cell::new(false) };
}

struct Overlay {
    hwnd: HWND,
    app: AppHandle,
    pointer: Pointer,
    sent: (bool, bool),
}

#[derive(Clone, Copy, Default)]
struct Pointer {
    over: bool,
    down: bool,
}

impl Pointer {
    fn appearance(self) -> (bool, bool) {
        (self.over, self.over && self.down)
    }

    fn release(&mut self, inside: bool) -> bool {
        let click = self.down && inside;
        self.down = false;
        self.over = inside;
        click
    }
}

pub(crate) fn setup(app: &AppHandle) -> tauri::Result<()> {
    let Some(main) = app.get_webview_window("main") else {
        return Ok(());
    };
    // Tao keeps WS_THICKFRAME and the system boxes for resize, snap and animations.
    // Its WM_NCCALCSIZE uses the monitor work area when maximized (including auto-hide).
    main.set_decorations(false)?;
    main.set_shadow(true)?;
    let hwnd = main.hwnd()?;
    // An optional Windows 11 attribute. Older Windows uses the same borderless frame.
    let _ = unsafe {
        DwmSetWindowAttribute(
            hwnd,
            DWMWA_WINDOW_CORNER_PREFERENCE,
            (&DWMWCP_ROUND as *const _) as _,
            size_of::<i32>() as u32,
        )
    };
    Ok(())
}

fn main_only(window: &WebviewWindow) -> Result<(), String> {
    if window.label() == "main" {
        Ok(())
    } else {
        Err("Caption controls belong to the main window".into())
    }
}

fn command_error(error: tauri::Error) -> String {
    error.to_string()
}

#[tauri::command]
pub(crate) fn win_minimize(window: WebviewWindow) -> Result<(), String> {
    main_only(&window)?;
    window.minimize().map_err(command_error)
}

#[tauri::command]
pub(crate) fn win_toggle_maximize(window: WebviewWindow) -> Result<(), String> {
    main_only(&window)?;
    if window.is_maximized().map_err(command_error)? {
        window.unmaximize().map_err(command_error)
    } else {
        window.maximize().map_err(command_error)
    }
}

#[tauri::command]
pub(crate) fn win_close(window: WebviewWindow) -> Result<(), String> {
    main_only(&window)?;
    window.close().map_err(command_error) // emits CloseRequested (tray.rs)
}

#[tauri::command]
pub(crate) fn win_drag(window: WebviewWindow) -> Result<(), String> {
    main_only(&window)?;
    window.start_dragging().map_err(command_error)
}

#[tauri::command]
pub(crate) fn win_state(window: WebviewWindow) -> Result<bool, String> {
    main_only(&window)?;
    window.is_maximized().map_err(command_error)
}

#[tauri::command]
pub(crate) fn win_max_rect(window: WebviewWindow, rect: Option<[i32; 4]>) -> Result<(), String> {
    main_only(&window)?;
    let main = window.clone();
    window
        .run_on_main_thread(move || place_overlay(&main, rect))
        .map_err(command_error)
}

pub(crate) fn window_changed(window: &Window, refresh: bool) {
    let Ok(hwnd) = window.hwnd() else { return };
    let maximized = unsafe { IsZoomed(hwnd).as_bool() };
    let changed = LAST_MAXIMIZED
        .try_with(|last| last.replace(Some(maximized)) != Some(maximized))
        .unwrap_or(true);
    if refresh || changed {
        call_main(
            window.app_handle(),
            "__kfWinbar",
            &format!("{{maximized:{maximized},refresh:true}}"),
        );
    }
}

fn overlay_with<T>(hwnd: HWND, f: impl FnOnce(&mut Overlay) -> T) -> Option<T> {
    OVERLAY
        .try_with(|slot| {
            let mut slot = slot.try_borrow_mut().ok()?;
            slot.as_mut().filter(|overlay| overlay.hwnd == hwnd).map(f)
        })
        .ok()
        .flatten()
}

fn overlay_handle() -> Option<HWND> {
    OVERLAY
        .try_with(|slot| slot.try_borrow().ok()?.as_ref().map(|overlay| overlay.hwnd))
        .ok()
        .flatten()
}

fn create_overlay(window: &WebviewWindow, parent: HWND) -> Option<HWND> {
    let instance = HINSTANCE(unsafe { GetModuleHandleW(PCWSTR::null()).ok()? }.0);
    let registered = REGISTERED.with(|registered| {
        if !registered.get() {
            // An empty background brush and no drawing, like Tauri's resize hit-test child.
            let class = WNDCLASSW {
                lpfnWndProc: Some(overlay_proc),
                hInstance: instance,
                hCursor: unsafe { LoadCursorW(None, IDC_ARROW) }.unwrap_or_default(),
                lpszClassName: CLASS,
                ..Default::default()
            };
            registered.set(unsafe { RegisterClassW(&class) } != 0);
        }
        registered.get()
    });
    if !registered {
        return None;
    }
    let hwnd = unsafe {
        CreateWindowExW(
            WS_EX_NOACTIVATE,
            CLASS,
            PCWSTR::null(),
            WS_CHILD,
            0,
            0,
            0,
            0,
            Some(parent),
            None,
            Some(instance),
            None,
        )
    }
    .ok()?;
    OVERLAY.with(|slot| {
        slot.replace(Some(Overlay {
            hwnd,
            app: window.app_handle().clone(),
            pointer: Pointer::default(),
            sent: (false, false),
        }));
    });
    Some(hwnd)
}

fn place_overlay(window: &WebviewWindow, rect: Option<[i32; 4]>) {
    let Ok(parent) = window.hwnd() else { return };
    let mut client = RECT::default();
    let rect = rect.filter(|&[x, y, w, h]| {
        (unsafe { GetClientRect(parent, &mut client) }).is_ok()
            && x >= 0
            && y >= 0
            && w > 0
            && h > 0
            && x.saturating_add(w) <= client.right
            && y.saturating_add(h) <= client.bottom
    });
    let Some([x, y, w, h]) = rect else {
        if let Some(hwnd) = overlay_handle() {
            hide_overlay(hwnd);
        }
        return;
    };
    let Some(hwnd) = overlay_handle().or_else(|| create_overlay(window, parent)) else {
        return; // The DOM button still handles clicks.
    };
    // Tauri's resize child owns the outer top edge in the restored window. Put the
    // maximize hit target directly below that region and above the WebView.
    let insert_after = unsafe {
        FindWindowExW(
            Some(parent),
            None,
            w!("TAURI_DRAG_RESIZE_BORDERS"),
            w!("TAURI_DRAG_RESIZE_WINDOW"),
        )
    }
    .unwrap_or(HWND_TOP);
    if unsafe {
        SetWindowPos(
            hwnd,
            Some(insert_after),
            x,
            y,
            w,
            h,
            SWP_NOACTIVATE | SWP_SHOWWINDOW,
        )
    }
    .is_err()
    {
        destroy_overlay(hwnd);
    }
}

fn destroy_overlay(hwnd: HWND) {
    hide_overlay(hwnd);
    let _ = unsafe { DestroyWindow(hwnd) };
}

fn hide_overlay(hwnd: HWND) {
    reset_pointer(hwnd);
    let _ = unsafe { ShowWindow(hwnd, SW_HIDE) };
}

fn reset_pointer(hwnd: HWND) {
    change_pointer(hwnd, |pointer| *pointer = Pointer::default());
    release_capture(hwnd);
}

fn release_capture(hwnd: HWND) {
    if unsafe { GetCapture() } == hwnd {
        let _ = unsafe { ReleaseCapture() };
    }
}

fn change_pointer<T>(hwnd: HWND, f: impl FnOnce(&mut Pointer) -> T) -> Option<T> {
    let (value, changed) = overlay_with(hwnd, |overlay| {
        let before = overlay.pointer.appearance();
        let value = f(&mut overlay.pointer);
        (value, before != overlay.pointer.appearance())
    })?;
    if changed {
        // Defer JS evaluation until out of the native mouse / window manager callback.
        let _ = unsafe { PostMessageW(Some(hwnd), POINTER_UPDATE, WPARAM(0), LPARAM(0)) };
    }
    Some(value)
}

fn send_pointer(hwnd: HWND) {
    if let Some(Some((app, (hover, pressed)))) = overlay_with(hwnd, |overlay| {
        let appearance = overlay.pointer.appearance();
        if overlay.sent == appearance {
            return None;
        }
        overlay.sent = appearance;
        Some((overlay.app.clone(), appearance))
    }) {
        call_main(
            &app,
            "__kfWinbar",
            &format!("{{hover:{hover},pressed:{pressed}}}"),
        );
    }
}

fn cursor_inside(hwnd: HWND) -> bool {
    let mut rect = RECT::default();
    let mut point = POINT::default();
    unsafe {
        GetWindowRect(hwnd, &mut rect).is_ok()
            && GetCursorPos(&mut point).is_ok()
            && point.x >= rect.left
            && point.x < rect.right
            && point.y >= rect.top
            && point.y < rect.bottom
    }
}

fn mouse_message_inside(hwnd: HWND, message: u32, position: LPARAM) -> bool {
    // Non-client mouse positions are in screen coordinates. Mouse capture changes
    // the release to a client message, whose coordinates are relative to the child.
    let x = i32::from(position.0 as i16);
    let y = i32::from((position.0 >> 16) as i16);
    let mut rect = RECT::default();
    let result = unsafe {
        if message == WM_NCLBUTTONUP {
            GetWindowRect(hwnd, &mut rect)
        } else {
            GetClientRect(hwnd, &mut rect)
        }
    };
    result.is_ok() && x >= rect.left && x < rect.right && y >= rect.top && y < rect.bottom
}

fn track_leave(hwnd: HWND) {
    let mut event = TRACKMOUSEEVENT {
        cbSize: size_of::<TRACKMOUSEEVENT>() as u32,
        dwFlags: TME_LEAVE | TME_NONCLIENT,
        hwndTrack: hwnd,
        dwHoverTime: 0,
    };
    let _ = unsafe { TrackMouseEvent(&mut event) };
}

unsafe extern "system" fn overlay_proc(hwnd: HWND, msg: u32, wp: WPARAM, lp: LPARAM) -> LRESULT {
    match msg {
        WM_NCHITTEST => return LRESULT(HTMAXBUTTON as isize),
        WM_MOUSEACTIVATE => return LRESULT(MA_NOACTIVATE as isize),
        WM_ERASEBKGND => return LRESULT(1),
        WM_NCMOUSEMOVE => {
            if change_pointer(hwnd, |p| !std::mem::replace(&mut p.over, true)) == Some(true) {
                track_leave(hwnd);
            }
        }
        WM_NCMOUSELEAVE => {
            let captured = unsafe { GetCapture() } == hwnd;
            let inside = captured && cursor_inside(hwnd);
            change_pointer(hwnd, |p| {
                p.over = inside;
                p.down &= captured;
            });
        }
        WM_NCLBUTTONDOWN => {
            change_pointer(hwnd, |p| {
                *p = Pointer {
                    over: true,
                    down: true,
                }
            });
            unsafe { SetCapture(hwnd) };
            track_leave(hwnd);
            // DefWindowProc would start its own modal caption-button loop.
            return LRESULT(0);
        }
        WM_MOUSEMOVE => {
            let inside = mouse_message_inside(hwnd, msg, lp);
            change_pointer(hwnd, |p| p.over = inside);
        }
        WM_NCLBUTTONUP | WM_LBUTTONUP => {
            let inside = mouse_message_inside(hwnd, msg, lp);
            let click = change_pointer(hwnd, |p| p.release(inside)) == Some(true);
            release_capture(hwnd);
            if inside {
                track_leave(hwnd);
            }
            if click {
                if let Ok(parent) = unsafe { GetParent(hwnd) } {
                    let command = if unsafe { IsZoomed(parent).as_bool() } {
                        SC_RESTORE
                    } else {
                        SC_MAXIMIZE
                    };
                    let _ = unsafe {
                        PostMessageW(
                            Some(parent),
                            WM_SYSCOMMAND,
                            WPARAM(command as usize),
                            LPARAM(0),
                        )
                    };
                }
            }
            return LRESULT(0);
        }
        WM_CAPTURECHANGED => {
            // Losing capture mid-press cancels it. Release after a normal click already cleared down.
            change_pointer(hwnd, |p| {
                if p.down {
                    *p = Pointer::default();
                }
            });
        }
        WM_CANCELMODE => reset_pointer(hwnd),
        WM_SHOWWINDOW if wp.0 == 0 => reset_pointer(hwnd),
        WM_DPICHANGED_BEFOREPARENT => hide_overlay(hwnd),
        POINTER_UPDATE => {
            send_pointer(hwnd);
            return LRESULT(0);
        }
        WM_NCDESTROY => {
            let _ = OVERLAY.try_with(|slot| {
                if let Ok(mut slot) = slot.try_borrow_mut() {
                    if slot.as_ref().is_some_and(|overlay| overlay.hwnd == hwnd) {
                        slot.take();
                    }
                }
            });
        }
        _ => {}
    }
    unsafe { DefWindowProcW(hwnd, msg, wp, lp) }
}

#[cfg(test)]
mod tests {
    use super::Pointer;

    #[test]
    fn release_toggles_only_after_an_inside_press() {
        let mut p = Pointer::default();
        assert!(!p.release(true));
        p.down = true;
        assert!(!p.release(false));
        assert!(!p.release(true));
        p.down = true;
        assert!(p.release(true));
        assert_eq!(p.appearance(), (true, false));
    }
}
