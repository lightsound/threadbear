import Foundation

/// A tick on the done card's Tasks strip on its way to the runner: which row
/// and what it asked for, kept as the command's value so the card shows it
/// at once and goes back if it's refused.
public struct DoneTaskTick: Sendable, Hashable {
    public enum Row: Sendable, Hashable {
        case close(taskId: String)
        case offer(String)
    }

    public var row: Row
    public var on: Bool

    public init(_ row: Row, on: Bool) {
        self.row = row
        self.on = on
    }

    public var change: ThreadChange {
        switch row {
        case let .close(taskId): .taskClosing(taskId: taskId, on: on)
        case let .offer(text): .trackOffer(text)
        }
    }

    /// The command's value: "1c<taskId>" or "1o<row>", the first character on or off.
    public var value: String {
        switch row {
        case let .close(taskId): (on ? "1" : "0") + "c" + taskId
        case let .offer(text): (on ? "1" : "0") + "o" + text
        }
    }

    public init?(value: String) {
        guard value.count >= 2 else { return nil }
        let on = value.first == "1"
        let kind = value.dropFirst().first
        let rest = String(value.dropFirst(2))
        switch kind {
        case "c": self.init(.close(taskId: rest), on: on)
        case "o": self.init(.offer(rest), on: on)
        default: return nil
        }
    }
}

/// The done card's Tasks strip as the Mac draws it (composer_card.rs
/// render_done_tasks), in its words: first the tasks that close with the
/// thread, then each "Track: " follow-up. The rest of `next` stays
/// follow-ups (`followUps`, their indexes).
public struct DoneTaskRows: Sendable, Hashable {
    public struct Close: Sendable, Hashable, Identifiable {
        public var taskId: String
        public var on: Bool
        public var words: String
        public var state: String
        public var tip: String
        public var id: String { taskId }
    }

    public struct Offer: Sendable, Hashable, Identifiable {
        public var row: String
        public var words: String
        public var ticked: Bool
        public var adding: Bool
        public var added: Int?
        public var state: String?
        public var tip: String
        public var id: String { row }
    }

    public var closes: [Close]
    public var offers: [Offer]
    public var followUps: [Int]

    public var isEmpty: Bool { closes.isEmpty && offers.isEmpty }

    public init(next: [String], strip: PhoneDoneTasks?, pickOne: Bool, pending: DoneTaskTick? = nil) {
        var offered: [String: Int?] = [:]
        if !pickOne { for o in strip?.offers ?? [] { offered[o.text] = o.number } }
        closes = (strip?.closes ?? []).map { c in
            let on = pending?.row == .close(taskId: c.taskId) ? pending!.on : c.on
            return Close(taskId: c.taskId, on: on, words: "Close #\(c.number) \(c.title)",
                         state: on ? "When you archive" : "Stays open",
                         tip: on ? "Closes when you archive this thread. Untick to keep it open" : "Stays open. Tick to close it when you archive this thread")
        }
        var seen = Set<String>()
        offers = next.compactMap { row in
            guard let number = offered[row], seen.insert(row).inserted else { return nil }
            let adding = number == nil && pending?.row == .offer(row)
            let words = "Track: " + (row.lowercased().hasPrefix("track:") ? String(row.dropFirst(6)) : row).trimmingCharacters(in: .whitespaces)
            return Offer(row: row, words: words, ticked: number != nil || adding, adding: adding, added: number,
                         state: number.map { "Added as #\($0)" },
                         tip: number != nil ? "In Backlog on your Tasks page" : adding ? "Adding to your tasks" : "Add this to your tasks, in Backlog")
        }
        followUps = next.indices.filter { !offered.keys.contains(next[$0]) }
    }
}
