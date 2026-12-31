import Foundation

let now = Date(timeIntervalSince1970: 10_000)
func at(_ seconds: Double) -> Date { now.addingTimeInterval(seconds) }

let first = Round.start(title: "First", next: "Second", of: 2, focusMin: 3, breakMin: 3, moreMin: 2, at: now)
precondition(first.phase == .focus && first.n == 1 && first.full == 180 && first.endsAt == at(180))
precondition(first.settled(at: at(179)) == first)
precondition(first.apply(.startBreak, seq: first.seq, at: at(179)) == first)

let paused = first.apply(.pause, seq: first.seq, at: at(20))!
precondition(paused.phase == .paused && paused.seq == first.seq + 1 && paused.left == 160 && paused.endsAt == nil)
precondition(paused.apply(.pause, seq: paused.seq, at: at(25)) == paused)
precondition(paused.apply(.resume, seq: first.seq, at: at(25)) == paused)
let resumed = paused.apply(.resume, seq: paused.seq, at: at(30))!
precondition(resumed.phase == .focus && resumed.seq == paused.seq + 1 && resumed.endsAt == at(190) && resumed.full == 180)
precondition(resumed.apply(.resume, seq: resumed.seq, at: at(40)) == resumed)

let over = resumed.settled(at: at(190))
precondition(over.phase == .over && over.seq == resumed.seq && over.endsAt == nil)
precondition(over.settled(at: at(191)) == over)
precondition(resumed.apply(.pause, seq: resumed.seq, at: at(191)) == over)
precondition(resumed.apply(.more, seq: paused.seq, at: at(191)) == over)
precondition(resumed.apply(.finish, seq: paused.seq, at: at(191)) == over)
let more = resumed.apply(.more, seq: resumed.seq, at: at(191))!
precondition(more.phase == .focus && more.seq == over.seq + 1 && more.n == 1 && more.full == 120 && more.endsAt == at(311))

let rest = over.apply(.startBreak, seq: over.seq, at: at(192))!
precondition(rest.phase == .rest && rest.seq == over.seq + 1 && rest.full == 180 && rest.endsAt == at(372))
precondition(rest.apply(.startRound, seq: rest.seq, at: at(193)) == rest)
let skipped = rest.apply(.skip, seq: rest.seq, at: at(193))!
precondition(skipped.phase == .focus && skipped.seq == rest.seq + 1 && skipped.n == 2 && skipped.endsAt == at(373))
let restOver = rest.settled(at: at(372))
precondition(restOver.phase == .restOver && restOver.seq == rest.seq && restOver.endsAt == nil)
precondition(rest.apply(.skip, seq: rest.seq, at: at(372)) == restOver)
let last = restOver.apply(.startRound, seq: restOver.seq, at: at(373))!
precondition(last.phase == .focus && last.seq == restOver.seq + 1 && last.n == 2 && last.endsAt == at(553))

for round in [first, paused, over] {
    let done = round.apply(.done, seq: round.seq, at: at(100))!
    precondition(done.phase == .finished && done.seq == round.seq + 1 && done.endsAt == nil && done.left == 0)
}
let finished = last.settled(at: at(553))
precondition(finished.phase == .finished && finished.seq == last.seq && finished.endsAt == nil)
precondition(last.apply(.more, seq: last.seq, at: at(554)) == finished)
let next = last.apply(.startNext, seq: last.seq, at: at(554))!
precondition(next.id != last.id && next.title == "Second" && next.n == 1 && next.of == 2)
precondition(next.phase == .focus && next.seq == finished.seq + 1 && next.endsAt == at(734))
precondition(finished.apply(.finish, seq: finished.seq, at: at(555)) == nil)
