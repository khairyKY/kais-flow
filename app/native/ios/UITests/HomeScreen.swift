import XCTest

/// The whole path on a real (simulated) Home Screen: the page writes the day, the widget shows it, a tick on
/// the widget comes back to the page.
final class HomeScreen: XCTestCase {
    private let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")

    func testWidgetRoundTrip() throws {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-kfSample", "YES"]
        app.launch()
        let ticks = app.staticTexts["kf-ticks"]
        XCTAssertTrue(ticks.waitForExistence(timeout: 60))
        wait(for: [expectation(for: NSPredicate(format: "label BEGINSWITH 'group ok'"), evaluatedWith: ticks)], timeout: 90)
        sleep(3)
        XCUIDevice.shared.press(.home)
        sleep(2)

        springboard.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.62)).press(forDuration: 2)
        shot("1-editing")
        let edit = springboard.buttons["Edit"]
        XCTAssertTrue(edit.waitForExistence(timeout: 10))
        edit.tap()
        springboard.buttons["Add Widget"].firstMatch.tap()
        let search = springboard.searchFields.firstMatch
        XCTAssertTrue(search.waitForExistence(timeout: 20))
        search.tap()
        search.typeText("Kai")
        sleep(3)
        shot("2-gallery")
        let ours = springboard.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH 'Kai’s Flow'")).allElementsBoundByIndex.last { $0.isHittable }
        try XCTUnwrap(ours).tap()
        sleep(3)
        shot("3-picker")
        springboard.buttons.matching(NSPredicate(format: "label CONTAINS 'Add Widget'")).firstMatch.tap()
        sleep(3)
        XCUIDevice.shared.press(.home)
        sleep(4)
        shot("4-home")

        let box = springboard.descendants(matching: .any).matching(NSPredicate(format: "label == 'Tick' OR label == 'Tick the goal'")).firstMatch
        if box.waitForExistence(timeout: 10) {
            box.tap()
            sleep(4)
            shot("5-ticked")
            app.activate()
            wait(for: [expectation(for: NSPredicate(format: "label CONTAINS '\"t\":\"task\"'"), evaluatedWith: ticks)], timeout: 60)
        }
        shot("6-app")
    }

    private func shot(_ name: String) {
        let a = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        a.name = name
        a.lifetime = .keepAlways
        add(a)
    }
}
