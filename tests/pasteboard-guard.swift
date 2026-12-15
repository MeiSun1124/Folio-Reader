// Keep all native clipboard representations in memory during the opt-in real handoff test.
import AppKit
import Foundation

let board = NSPasteboard.general
let generation = board.changeCount
var snapshot = [NSPasteboardItem]()
for entry in board.pasteboardItems ?? [] {
    let clone = NSPasteboardItem()
    for type in entry.types {
        guard let data = entry.data(forType: type), clone.setData(data, forType: type) else { exit(2) }
    }
    snapshot.append(clone)
}
print("ready")
fflush(stdout)
guard let expected = readLine(), let bytes = Data(base64Encoded: expected),
      let prompt = String(data: bytes, encoding: .utf8) else { exit(0) }
if board.changeCount != generation && board.string(forType: .string) == prompt {
    board.clearContents()
    if !snapshot.isEmpty && !board.writeObjects(snapshot) { exit(3) }
}
