// The done card's Tasks strip on the iPhone, in the Mac's words
// (docs/protocol/task-workspace.md, "On the phone and the website").
import Foundation
import Testing
@testable import ThreadbearKit

private let next = ["Track: Turn on import sorting in CI", "Rename the helper file", "TRACK:  Check the bank"]
private let strip = PhoneDoneTasks(closes: [.init(taskId: "t1", number: 5, title: "Relay keys", on: true)],
                                   offers: [.init(text: next[0], number: 12), .init(text: next[2])])

@Test func closesAndOffersReadAsOnTheMac() {
    let rows = DoneTaskRows(next: next, strip: strip, pickOne: false)
    #expect(rows.closes.map(\.words) == ["Close #5 Relay keys"])
    #expect(rows.closes.map(\.state) == ["When you archive"])
    #expect(rows.offers.map(\.words) == ["Track: Turn on import sorting in CI", "Track: Check the bank"])
    #expect(rows.offers.map(\.state) == ["Added as #12", nil])
    #expect(rows.offers.map(\.ticked) == [true, false])
    #expect(rows.followUps == [1])
}

@Test func aTickOnItsWayShowsAtOnce() {
    let unticking = DoneTaskRows(next: next, strip: strip, pickOne: false, pending: DoneTaskTick(.close(taskId: "t1"), on: false))
    #expect(unticking.closes.first?.on == false)
    #expect(unticking.closes.first?.state == "Stays open")
    let adding = DoneTaskRows(next: next, strip: strip, pickOne: false, pending: DoneTaskTick(.offer(next[2]), on: true))
    #expect(adding.offers[1].ticked && adding.offers[1].adding)
    // Its value round-trips, so the command store can carry it.
    let tick = DoneTaskTick(.offer("Track: a:b"), on: true)
    #expect(DoneTaskTick(value: tick.value) == tick)
    #expect(DoneTaskTick(value: DoneTaskTick(.close(taskId: "t_1"), on: false).value) == DoneTaskTick(.close(taskId: "t_1"), on: false))
}

@Test func withoutAStripOrOnAPickOneCardEveryRowIsAFollowUp() {
    let none = DoneTaskRows(next: next, strip: nil, pickOne: false)
    #expect(none.isEmpty && none.followUps == [0, 1, 2])
    let pickOne = DoneTaskRows(next: next, strip: strip, pickOne: true)
    #expect(pickOne.offers.isEmpty && pickOne.followUps == [0, 1, 2] && pickOne.closes.count == 1)
}

@Test func aStripDecodesLeniently() throws {
    let json = #"{"closes":[{"taskId":"t1","number":5,"title":"Relay keys","on":false},{"bad":1}],"offers":[{"text":"Track: X","number":3},{"text":"Track: Y"}]}"#
    let decoded = try JSONDecoder().decode(PhoneDoneTasks.self, from: Data(json.utf8))
    #expect(decoded.closes == [.init(taskId: "t1", number: 5, title: "Relay keys", on: false)])
    #expect(decoded.offers == [.init(text: "Track: X", number: 3), .init(text: "Track: Y")])
}
