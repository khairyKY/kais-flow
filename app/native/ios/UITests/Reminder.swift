import XCTest

/// A reminder's "In 10 min" with the app killed: the phone plans it again and the page gets the press. Then the swipe back.
final class Reminder: XCTestCase {
    @MainActor
    func testReminderButtonAndSwipe() {
        continueAfterFailure = false
        let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        let app = XCUIApplication()
        app.launchArguments = ["-kfReminder", "YES"]
        app.launch()
        let allow = springboard.buttons["Allow"].firstMatch
        if allow.waitForExistence(timeout: 8) { allow.tap() }
        let seen = app.staticTexts["kf-reminder"]
        XCTAssertTrue(seen.waitForExistence(timeout: 30))
        wait(for: [expectation(for: NSPredicate(format: "label CONTAINS 'again [30'"), evaluatedWith: seen)], timeout: 20)
        XCUIDevice.shared.press(.home)
        app.terminate()

        let banner = springboard.descendants(matching: .any)
            .matching(NSPredicate(format: "identifier == 'NotificationShortLookView' AND label CONTAINS 'Water the plants'")).firstMatch // the island test leaves a round of its own
        XCTAssertTrue(banner.waitForExistence(timeout: 45), "no reminder")
        banner.press(forDuration: 1.5)
        let later = springboard.buttons["In 10 min"].firstMatch
        XCTAssertTrue(later.waitForExistence(timeout: 10), "the reminder has no buttons")
        later.tap()
        sleep(5)

        app.launchArguments = ["-kfReminder", "look"]
        app.launch()
        XCTAssertTrue(seen.waitForExistence(timeout: 30))
        wait(for: [expectation(for: NSPredicate(format: "label CONTAINS 'snooze10' AND label CONTAINS 'sim1' AND label CONTAINS 'again [600'"), evaluatedWith: seen)], timeout: 20)

        app.coordinate(withNormalizedOffset: CGVector(dx: 0.001, dy: 0.5))
            .press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.7, dy: 0.5)))
        wait(for: [expectation(for: NSPredicate(format: "label CONTAINS 'swiped back'"), evaluatedWith: seen)], timeout: 10)
    }
}
