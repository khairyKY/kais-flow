import XCTest

final class Island: XCTestCase {
    @MainActor
    func testIsland() {
        let app = XCUIApplication()
        let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        app.launch()
        let page = app.buttons["kf-island-test"]
        if page.waitForExistence(timeout: 30) { tap(page) }
        let start = app.buttons["kf-island-start"]
        let opened = start.waitForExistence(timeout: 10)
        let allow = springboard.buttons["Allow"].firstMatch
        tap(allow)
        tap(start)
        if allow.waitForExistence(timeout: 8) { tap(allow) }
        sleep(3)
        let waitUntilOver = Date().addingTimeInterval(250)

        let device = XCUIDevice.shared
        device.press(.home)
        sleep(2)
        shot("island-1-small")
        let island = springboard.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.03))
        island.press(forDuration: 1.3)
        sleep(2)
        shot("island-2-open")
        let pause = springboard.buttons["Pause"].firstMatch
        guard pause.waitForExistence(timeout: 5) else { return XCTFail("The island is empty: iOS could not draw it") }
        tap(pause)
        let resume = springboard.buttons["Resume"].firstMatch
        let paused = resume.waitForExistence(timeout: 40) // a cold simulator took 9 s to wake the button
        shot("island-3-paused")
        tap(resume)
        sleep(2)

        let lock = NSSelectorFromString("pressLockButton")
        let canLock = device.responds(to: lock)
        if canLock {
            _ = device.perform(lock)
            sleep(2)
            _ = device.perform(lock)
            sleep(2)
        }
        shot("island-4-lock")
        if canLock {
            let bottom = springboard.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.99))
            let middle = springboard.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.30))
            bottom.press(forDuration: 0.05, thenDragTo: middle)
            sleep(2)
        }
        device.press(.home)
        Thread.sleep(forTimeInterval: max(0, waitUntilOver.timeIntervalSinceNow))
        shot("island-5-over")
        island.press(forDuration: 1.3)
        sleep(2)
        shot("island-6-over-open")

        app.activate()
        if !start.exists { tap(page) }
        let log = app.staticTexts["kf-island-log"]
        let sawLog = log.waitForExistence(timeout: 10)
        shot("island-7-results")
        XCTAssertTrue(opened, "The Island test page opened")
        XCTAssertTrue(paused, "Pause on the island paused the round")
        XCTAssertTrue(sawLog && log.label.contains("Island started ("), "The results report that the island started")
    }

    @MainActor
    private func tap(_ element: XCUIElement) {
        if element.exists && element.isHittable { element.tap() }
    }

    @MainActor
    private func shot(_ name: String) {
        let attachment = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}
