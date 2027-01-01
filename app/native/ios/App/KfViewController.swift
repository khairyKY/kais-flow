import Capacitor
import SwiftUI
import UIKit
import UserNotifications
import WebKit
import WidgetKit

/// The iPhone shell's page. Gives it the same `window.KaisFlowWidgets` the Android app has
/// (src/features/widgets/native.ts): the snapshot goes to the shared folder, the ticks made on widgets
/// come back. A web view can't answer a call at once as Android's bridge does, so takeQueue() hands over
/// what the shell has already put in the page and asks for more; the shell answers through
/// `__kfWidgetQueue`, the page's own "a tick landed" hook, and forgets a tick only once the page has it.
final class KfViewController: CAPBridgeViewController, WKScriptMessageHandler {
    private var delivering = false
    private var bar: NSKeyValueObservation?

    override func capacitorDidLoad() {
        RoundKeeper.shared.install() // after Capacitor's own notification handler
        guard let web = webView else { return }

        // Behind the page before it draws: the colour it wore last time (its own theme-color), so Night never opens on white paper.
        let kept = UserDefaults.standard.array(forKey: "kf-paper") as? [Double] ?? []
        let paper = kept.count == 3 ? UIColor(red: kept[0], green: kept[1], blue: kept[2], alpha: 1) : web.backgroundColor
        view.backgroundColor = paper
        web.backgroundColor = paper
        web.scrollView.backgroundColor = paper
        bar = web.observe(\.themeColor) { web, _ in
            MainActor.assumeIsolated {
                var (r, g, b, a) = (CGFloat.zero, CGFloat.zero, CGFloat.zero, CGFloat.zero)
                guard let color = web.themeColor, color.getRed(&r, green: &g, blue: &b, alpha: &a), a == 1 else { return }
                web.backgroundColor = color
                web.scrollView.backgroundColor = color
                UserDefaults.standard.set([r, g, b].map(Double.init), forKey: "kf-paper")
            }
        }

        // The iPhone's Back: a swipe from the left edge (lib/androidBack.ts decides what it closes).
        let edge = UIScreenEdgePanGestureRecognizer(target: self, action: #selector(swipedBack))
        edge.edges = .left
        web.addGestureRecognizer(edge)
        web.scrollView.panGestureRecognizer.require(toFail: edge)

        web.configuration.userContentController.add(WeakHandler(self), name: "kfWidgets")
        web.configuration.userContentController.addUserScript(WKUserScript(source: """
            (() => {
              const send = (m) => window.webkit.messageHandlers.kfWidgets.postMessage(m)
              let queue = '[]'
              window.__kfWidgetGive = (q) => {
                if (typeof window.__kfWidgetQueue !== 'function') return false
                queue = q
                window.__kfWidgetQueue()
                return true
              }
              window.KaisFlowWidgets = {
                setSnapshot: (json) => send({ snapshot: json }),
                setFocus: (json) => send({ focus: json }),
                focusChecks: () => send({ focusChecks: true }),
                takeQueue: () => { const q = queue; queue = '[]'; if (q === '[]') send({ take: true }); return q },
              }
            })()
            """, injectionTime: .atDocumentStart, forMainFrameOnly: true))

        let on = NotificationCenter.default
        on.addObserver(forName: .capacitorOpenURL, object: nil, queue: .main) { [weak self] note in
            guard let url = (note.object as? [String: Any])?["url"] as? URL else { return }
            MainActor.assumeIsolated { self?.open(widget: url) }
        }
        on.addObserver(forName: .kfRoute, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.openRoute() }
        }
        on.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated {
                self?.openRoute()
                self?.deliver()
            }
        }
        on.addObserver(forName: .kfFocusQueue, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.deliver() }
        }
        #if DEBUG
        sampleForSimulator()
        focusForSimulator()
        reminderForSimulator()
        #endif
    }

    @objc private func swipedBack(_ edge: UIScreenEdgePanGestureRecognizer) {
        guard edge.state == .ended, edge.translation(in: view).x > 90 || edge.velocity(in: view).x > 600 else { return }
        webView?.evaluateJavaScript("typeof __kfBack === 'function' && (__kfBack(), true)") { [weak self] heard, _ in
            #if DEBUG
            if heard as? Bool == true { self?.opened = "swiped back" }
            #endif
        }
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, let body = message.body as? [String: Any] else { return }
        if let json = body["snapshot"] as? String {
            Store.save(json)
            WidgetCenter.shared.reloadAllTimelines()
        } else if let json = body["focus"] as? String {
            Task { await RoundKeeper.shared.push(json) }
        } else if body["focusChecks"] != nil {
            let page = UIHostingController(rootView: FocusChecksPage(checks: FocusChecks.shared))
            page.modalPresentationStyle = .pageSheet
            present(page, animated: true)
        } else if body["take"] != nil {
            deliver()
        }
    }

    /// The queued ticks into the page, if it is ready for them.
    private func deliver() {
        let ops = Store.queue()
        guard !delivering, !ops.isEmpty, let q = Self.js(ops).flatMap({ Self.js($0) }) else { return }
        delivering = true
        webView?.evaluateJavaScript("typeof __kfWidgetGive === 'function' && __kfWidgetGive(\(q))") { [weak self] taken, _ in
            self?.delivering = false
            // Again: a press made meanwhile waits in the queue.
            if taken as? Bool == true, Store.drop(ops) { self?.deliver() }
        }
    }

    // ── A tap on a widget: a route, maybe with ?kfAction= (MainActivity.openFromWidget) ──

    private func open(widget url: URL) {
        guard url.scheme == "kfwidget", let c = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return }
        open(path: c.percentEncodedPath + (c.percentEncodedQuery.map { "?" + $0 } ?? ""))
    }

    private func openRoute() {
        if let path = Store.takeRoute() { open(path: path) }
    }

    /// An open page goes there in place; a page that isn't up yet loads the route.
    private func open(path: String) {
        #if DEBUG
        opened = path
        #endif
        guard path.hasPrefix("/"), !path.hasPrefix("//"), let p = Self.js(path) else { return }
        let js = "(typeof __kfWidgetOpen === 'function' && __kfWidgetOpen(\(p))) || (typeof kaisFlowOpen === 'function' && kaisFlowOpen(\(p))) || false"
        webView?.evaluateJavaScript(js) { [weak self] handled, _ in
            guard handled as? Bool != true, let self, let base = self.bridge?.config.serverURL,
                  let url = URL(string: path, relativeTo: base) else { return }
            self.webView?.load(URLRequest(url: url.absoluteURL))
        }
    }

    /// A value as a JavaScript literal.
    private static func js(_ value: Any) -> String? {
        (try? JSONSerialization.data(withJSONObject: value, options: .fragmentsAllowed)).flatMap { String(data: $0, encoding: .utf8) }
    }

    #if DEBUG
    private var opened = "nothing"

    /// `-kfFocus YES`: a 1-minute round, and from then on the checks' log as a label the UI test can read.
    private func focusForSimulator() {
        let defaults = UserDefaults.standard
        let start = defaults.string(forKey: "kfFocus") != nil
        if start { defaults.set(true, forKey: "kf-focus-log-shown") }
        guard defaults.bool(forKey: "kf-focus-log-shown") else { return }
        let seen = UILabel(frame: CGRect(x: 20, y: 140, width: 360, height: 420))
        seen.accessibilityIdentifier = "kf-island-log"
        seen.numberOfLines = 0
        seen.font = .systemFont(ofSize: 10)
        view.addSubview(seen)
        Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { _ in
            MainActor.assumeIsolated { seen.text = FocusChecks.shared.log.prefix(30).joined(separator: "\n") }
        }
        if start { DispatchQueue.main.asyncAfter(deadline: .now() + 2) { Task { await RoundKeeper.shared.startTest() } } }
    }

    /// `-kfReminder YES`: a made-up task's reminder as the page would plan it, and a label with what its button and the edge swipe did.
    private func reminderForSimulator() {
        guard UserDefaults.standard.string(forKey: "kfReminder") != nil else { return }
        let seen = UILabel(frame: CGRect(x: 20, y: 60, width: 360, height: 90))
        seen.accessibilityIdentifier = "kf-reminder"
        seen.numberOfLines = 0
        seen.font = .systemFont(ofSize: 10)
        view.addSubview(seen)
        let center = UNUserNotificationCenter.current()
        Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { _ in
            center.getPendingNotificationRequests { waiting in
                let again = waiting.filter { $0.identifier == "4242" }.compactMap { ($0.trigger as? UNTimeIntervalNotificationTrigger)?.timeInterval }
                DispatchQueue.main.async { seen.text = "\(self.opened); queue \(Self.js(Store.queue()) ?? "?"); again \(again)" }
            }
        }
        guard UserDefaults.standard.string(forKey: "kfReminder") == "YES" else { return }
        center.requestAuthorization(options: [.alert, .sound]) { _, _ in
            center.setNotificationCategories([UNNotificationCategory(identifier: "sim", actions: [
                UNNotificationAction(identifier: "done", title: "Done"), UNNotificationAction(identifier: "snooze10", title: "In 10 min"),
            ], intentIdentifiers: [])])
            let content = UNMutableNotificationContent()
            content.title = "Water the plants"
            content.categoryIdentifier = "sim"
            content.userInfo = ["cap_extra": ["taskIds": ["sim1"], "url": "/tasks"]]
            center.add(UNNotificationRequest(identifier: "4242", content: content, trigger: UNTimeIntervalNotificationTrigger(timeInterval: 30, repeats: false)))
        }
    }

    /// Simulator check only (`-kfSample YES`, or `empty` for a day with no goal; never in the IPA): writes the made-up day through the page's
    /// own bridge, and shows the ticks that came back as a label the UI test can read.
    private func sampleForSimulator() {
        guard let which = UserDefaults.standard.string(forKey: "kfSample") else { return }
        let seen = UILabel(frame: CGRect(x: 20, y: 60, width: 340, height: 70))
        seen.accessibilityIdentifier = "kf-ticks"
        seen.text = "waiting"
        seen.numberOfLines = 0
        view.addSubview(seen)
        DispatchQueue.main.asyncAfter(deadline: .now() + 15) { [weak self] in
            var sample = Sample.today()
            if which == "empty" { sample["goal"] = NSNull() }
            guard let self, let day = Self.js(sample).flatMap({ Self.js($0) }) else { return }
            let ask = Store.queue().isEmpty ? "KaisFlowWidgets.setSnapshot(\(day));" : ""
            self.webView?.evaluateJavaScript("""
                window.__kfWidgetQueue = () => { window.__kfSeen = (window.__kfSeen || '') + KaisFlowWidgets.takeQueue() };
                \(ask) KaisFlowWidgets.takeQueue(); true
                """)
            Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { _ in
                self.webView?.evaluateJavaScript("window.__kfSeen || 'none'") { text, _ in
                    seen.text = "\(Store.folder == nil ? "no group" : "group ok") opened \(self.opened) \(text as? String ?? "?")"
                }
            }
        }
    }
    #endif
}

/// The content controller keeps its handler; this keeps the page's controller free to go.
private final class WeakHandler: NSObject, WKScriptMessageHandler {
    weak var to: WKScriptMessageHandler?
    init(_ to: WKScriptMessageHandler) { self.to = to }
    func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage) { to?.userContentController(c, didReceive: m) }
}
