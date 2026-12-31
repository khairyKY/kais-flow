import XCTest

final class Island: XCTestCase {
    private let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")

    /// A 1-minute round from the island alone: with the app asleep, then with the app killed.
    @MainActor
    func testIsland() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-kfFocus", "YES"]
        app.launch()
        let allow = springboard.buttons["Allow"].firstMatch
        if allow.waitForExistence(timeout: 30) { allow.tap() }
        let log = app.staticTexts["kf-island-log"]
        XCTAssertTrue(log.waitForExistence(timeout: 20))
        wait(for: [expectation(for: NSPredicate(format: "label CONTAINS 'Island started ('"), evaluatedWith: log)], timeout: 30)

        XCUIDevice.shared.press(.home)
        sleep(2)
        shot("island-1-small")
        open(until: "Pause")
        shot("island-2-open")
        press("Pause", then: "Resume") // the time stands still from here
        shot("island-3-paused")
        lockScreen("island-4-lock")

        app.terminate()
        sleep(2)
        open(until: "Resume")
        shot("island-5-app-killed")
        press("Resume", then: "Pause")
        springboard.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.7)).tap() // an open island hides the banner

        // The round's own minute, with nobody there: the notice on time, then iOS redraws the island when it likes.
        _ = springboard.descendants(matching: .any)["NotificationShortLookView"].firstMatch.waitForExistence(timeout: 62)
        shot("island-6-notice")
        sleep(130) // iOS redrew it 100 s late here
        shot("island-6-over")
        lockScreen("island-7-over-lock")
        open(until: "Start break")
        shot("island-8-over-open")
        press("Start break", then: "Skip")
        shot("island-9-break")
        press("Skip", then: "Pause")

        app.launchArguments = []
        app.activate()
        XCTAssertTrue(log.waitForExistence(timeout: 30))
        sleep(3)
        shot("island-10-results")
        XCTAssertTrue(log.label.contains("startBreak from island"), log.label)
        XCTAssertTrue(log.label.contains("Notification shown: Round 1 done"), log.label)
    }

    @MainActor
    private func open(until name: String) {
        let button = springboard.buttons[name].firstMatch
        for _ in 0..<4 where !button.exists {
            springboard.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.03)).press(forDuration: 1.3)
            if button.waitForExistence(timeout: 10) { return }
        }
        if !button.exists { shot("island-missing-\(name)") }
        XCTAssertTrue(button.exists, "The open island has no \(name)")
    }

    @MainActor
    private func press(_ name: String, then next: String) {
        let button = springboard.buttons[name].firstMatch, answer = springboard.buttons[next].firstMatch
        button.tap()
        var answered = answer.waitForExistence(timeout: 20) // a cold simulator took 9 s to wake the button
        if !answered && button.exists { // the simulator dropped a tap made while the island was changing; a double press does no harm
            shot("island-tapped-again-\(name)")
            button.tap()
            answered = answer.waitForExistence(timeout: 25)
        }
        if !answered { shot("island-stuck-\(name)") }
        XCTAssertTrue(answered, "\(name) did not bring \(next)")
    }

    @MainActor
    private func lockScreen(_ name: String) {
        let device = XCUIDevice.shared, lock = NSSelectorFromString("pressLockButton")
        device.press(.home)
        guard device.responds(to: lock) else { return }
        _ = device.perform(lock)
        sleep(2)
        _ = device.perform(lock)
        sleep(2)
        shot(name)
        springboard.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.99))
            .press(forDuration: 0.05, thenDragTo: springboard.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.30)))
        sleep(2)
        device.press(.home)
        sleep(1)
    }

    @MainActor
    private func shot(_ name: String) {
        let attachment = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}
