import SwiftUI
import ThreadbearKit

/// Inbox shortcuts open the existing sheets or push Settings. None stays selected.
struct InboxActionBar: View {
    @Environment(AppModel.self) private var model
    let settings: () -> Void
    let tasks: () -> Void
    let projects: () -> Void
    let newThread: () -> Void

    var body: some View {
        let hasTasks = model.runners.contains { $0.taskWorkspace == true }
        let count = 2 + (hasTasks ? 1 : 0) + (model.hasProjectTasks ? 1 : 0)
        HStack(spacing: 0) {
            shortcut("Settings", symbol: "gearshape", action: settings)
            if hasTasks {
                shortcut("Tasks", symbol: "checklist", action: tasks)
                    .accessibilityHint("Save a task without starting a thread")
            }
            if model.hasProjectTasks {
                shortcut("Projects", symbol: "square.stack", action: projects)
                    .accessibilityHint("Each project's State and tasks")
            }
            shortcut("New thread", symbol: "square.and.pencil", action: newThread)
        }
        .frame(maxWidth: CGFloat(count) * 92)
        .padding(5)
        .modifier(InboxBarBackground())
        .padding(.horizontal, 16)
        .padding(.vertical, 8)
    }

    private func shortcut(_ title: String, symbol: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            VStack(spacing: 3) {
                Image(systemName: symbol)
                    .font(.title2)
                    .frame(height: 26)
                Text(title)
                    .font(.caption2.weight(.medium))
                    .lineLimit(1)
                    .minimumScaleFactor(0.75)
            }
            .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
            .frame(maxWidth: .infinity, minHeight: 52)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(title)
        .accessibilityShowsLargeContentViewer { Label(title, systemImage: symbol) }
    }
}

private struct InboxBarBackground: ViewModifier {
    @ViewBuilder func body(content: Content) -> some View {
        if #available(iOS 26, *) {
            content.glassEffect(.regular, in: Capsule())
        } else {
            content
                .background(.regularMaterial, in: Capsule())
                .shadow(color: .black.opacity(0.14), radius: 10, y: 3)
        }
    }
}

/// A fixed field above the list so pulling down still reveals the bear.
/// Keep Cancel available after dismissing the keyboard with a query.
struct InboxSearchField: View {
    @Binding var query: String
    @FocusState.Binding var focused: Bool

    var body: some View {
        HStack(spacing: 8) {
            HStack(spacing: 8) {
                Image(systemName: "magnifyingglass")
                    .accessibilityHidden(true)
                TextField("Search", text: $query)
                    .focused($focused)
                    .accessibilityAddTraits(.isSearchField)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .submitLabel(.search)
                    .onSubmit { focused = false }
                if !query.isEmpty {
                    Button {
                        query = ""
                        focused = true
                    } label: {
                        Image(systemName: "xmark.circle.fill")
                            .foregroundStyle(.secondary)
                            .frame(width: 44, height: 44)
                            .contentShape(Rectangle())
                    }
                    .accessibilityLabel("Clear search")
                }
            }
            .padding(.leading, 16)
            .padding(.trailing, query.isEmpty ? 16 : 0)
            .frame(minHeight: 48)
            .contentShape(Capsule())
            .onTapGesture { focused = true }
            .modifier(InboxBarBackground())
            if focused || !query.isEmpty {
                Button {
                    focused = false
                    query = ""
                } label: {
                    Image(systemName: "xmark")
                        .frame(width: 48, height: 48)
                        .contentShape(Circle())
                }
                .accessibilityLabel("Cancel search")
                .modifier(InboxBarBackground())
            }
        }
        .buttonStyle(.plain)
        .padding(.horizontal, 20)
        .padding(.vertical, 6)
    }
}
