#if os(iOS)
import KunaCore
import SwiftUI
import UIKit

/// What is being written to an agent: one text for its conversation, its plots and its review,
/// as the Mac's prompt is one under all of them.
@MainActor @Observable
final class PromptDraft {
  var text = ""
  /// shown over the plots and the review (the conversation always shows it)
  var shown = false
  /// the list of models is up: the panel Claude Code drew for it is shown there, not as a card
  var picking = false
  /// "Type something." was tapped on this question: what is sent goes to it as its answer
  var answering: String?
}

/// The agents whose screens are open: each keeps its conversation and its terminal for as long
/// as it is on the navigation path, also while its plots or its review are on top.
@MainActor
final class OpenAgents {
  struct Open {
    let session: AgentSession
    let terminal: TerminalHolder
    /// review comments written and not yet sent
    let review: ReviewDraft
    let prompt: PromptDraft
  }

  private var open: [String: Open] = [:]
  /// in the order they were last looked at
  private var order: [String] = []

  func get(_ key: String, _ model: AppModel) -> Open {
    if order.last != key {
      order.removeAll { $0 == key }
      order.append(key)
    }
    if let found = open[key] { return found }
    let session = AgentSession(key: key, model: model)
    let made = Open(session: session, terminal: TerminalHolder(session: session), review: ReviewDraft(), prompt: PromptDraft())
    open[key] = made
    return made
  }

  /// The agents on screen keep everything; the last few looked at keep their conversation and
  /// what was being written to them, for swapping back, and only their terminals close.
  func keep(only keys: Set<String>) {
    let recent = Set(order.suffix(6))
    for (key, value) in open where !keys.contains(key) {
      // one with a message still queued is kept until that is typed
      if recent.contains(key) || !value.session.queued.isEmpty {
        value.session.detach()
      } else {
        value.session.close()
        open[key] = nil
      }
    }
    order.removeAll { open[$0] == nil }
  }

  /// The app is being left: queued messages are typed now (`AgentSession.handOver`). True when there were any.
  func handOver() -> Bool {
    let waiting = open.values.filter { !$0.session.queued.isEmpty }
    for one in waiting { one.session.handOver() }
    return !waiting.isEmpty
  }
}

/// One agent: its conversation, and under it a box to write to it, which also says what it is doing.
struct AgentScreen: View {
  let model: AppModel
  let key: String
  @Binding var path: [Route]
  let open: OpenAgents
  @Environment(\.look) private var look
  /// its terminal in place of its conversation: first, unless Settings say the conversation
  // (bool(forKey:) also reads a launch argument's `NO`, which comes as text)
  @State private var terminal = UserDefaults.standard.object(forKey: "opensTerminal") == nil || UserDefaults.standard.bool(forKey: "opensTerminal")
  @State private var failure: Notice?
  @State private var renaming = false
  @State private var name = ""
  @FocusState private var typing: Bool
  @State private var atEnd = true

  var body: some View {
    let here = open.get(key, model)
    let session = here.session
    let agent = model.agent(key)
    VStack(spacing: 0) {
      if let agent {
        if terminal {
          TerminalScreen(model: model, session: session, holder: here.terminal)
        } else {
          conversation(agent, here)
        }
      } else {
        ContentUnavailableView("This agent is gone", systemImage: "moon.zzz", description: Text("It is no longer on its host, or its host is not connected."))
      }
    }
    .background(look.ground)
    // a file a reply names opens in the viewer, among the agent's other files
    .environment(\.openURL, OpenURLAction { url in
      guard url.scheme == "kuna-file" else { return .systemAction }
      hideKeyboard()
      path.append(.plots(key, String(url.absoluteString.dropFirst("kuna-file:".count)).removingPercentEncoding))
      return .handled
    })
    .navigationBarTitleDisplayMode(.inline)
    .toolbar {
      if let agent {
        ToolbarItem(placement: .principal) { switcher(agent) }
        ToolbarItemGroup(placement: .primaryAction) {
          // a terminal of its own has no conversation to go back to
          if agent.shell != true {
            Button(terminal ? "Conversation" : "Terminal", systemImage: terminal ? "text.bubble" : "apple.terminal") {
              hideKeyboard()
              terminal.toggle()
            }
            .accessibilityIdentifier("open-terminal")
          }
          Menu("More", systemImage: "ellipsis") {
            Button("Plots and files", systemImage: "photo.on.rectangle.angled") { path.append(.plots(key)) }
            Button("Review changes", systemImage: "plus.forwardslash.minus") { path.append(.review(key)) }
            Button("Files of its folder", systemImage: "doc.text.magnifyingglass") { path.append(.files(agent.host, agent.base)) }
            if let place = model.place(of: key) {
              Button("New terminal here", systemImage: "apple.terminal") { Task { await startTerminal(model, place.project, place.folder, agent.base, $path, $failure) } }
            }
            Divider()
            Button("Rename", systemImage: "pencil") {
              name = model.name(of: agent)
              renaming = true
            }
            AgentActions(model: model, agent: agent, failure: $failure, gone: { path.removeAll { $0 == .agent(key) } })
          }
          .accessibilityIdentifier("agent-more")
        }
      }
    }
    .alert("Name this agent", isPresented: $renaming) {
      TextField("Name", text: $name)
      Button("Save") { model.rename(key, to: name) }
      Button("Cancel", role: .cancel) {}
    } message: {
      Text("Only on this phone. Empty takes its own title back.")
    }
    .alert(item: $failure) { Alert(title: Text($0.title), message: Text($0.text)) }
    .task(id: key) { await session.follow() }
    .task(id: key) { await session.watchScreen() }
    // it waits for an answer: its screen is opened, so the question can be read and answered from here
    .task(id: agent?.status == "waiting") {
      if agent?.status == "waiting", agent?.shell != true { try? await session.attach() }
    }
    .onChange(of: agent?.transcriptSize) { Task { await session.pull() } }
    // its conversation is read, or its screen is open: the connection to it stands
    .onChange(of: (session.loaded || session.terminal != nil) && model.links[agent?.host ?? ""]?.ready == true) { _, there in
      if there { Haptic.play(.opened) }
    }
    .onAppear {
      // an agent that is not Claude Code has no conversation to read: its terminal is the agent
      if let agent, !agent.isBackground, agent.sessionId == nil, agent.transcriptPath == nil { terminal = true }
    }
  }

  private func place(_ agent: Agent) -> String {
    let folder = (model.place(of: agent.key)?.folder.name).map(model.plain) ?? agent.cwd.split(separator: "/").last.map(String.init) ?? agent.cwd
    return "\(folder) · \(agent.host)"
  }

  /// The agent's name; a tap lists the other agents, to swap to one without going back home.
  private func switcher(_ agent: Agent) -> some View {
    var seen: Set<String> = [key]
    let others = model.tree.flatMap(\.agents).filter { $0.alive && seen.insert($0.key).inserted }
      .sorted { ($0.status == "waiting" ? 1 : 0, max($0.attnTs, $0.activityTs)) > ($1.status == "waiting" ? 1 : 0, max($1.attnTs, $1.activityTs)) }
    return Menu {
      ForEach(others.prefix(14)) { other in
        Button {
          hideKeyboard()
          if let at = path.lastIndex(of: .agent(key)) { path[at] = .agent(other.key) }
        } label: {
          Label(model.name(of: other), systemImage: other.shell == true ? "apple.terminal" : other.status == "waiting" ? "exclamationmark.bubble" : other.status == "working" ? "ellipsis.bubble" : "bubble")
          Text("\(place(other)) · \(other.status == "waiting" ? "needs you" : statusWord(other))")
        }
      }
    } label: {
      VStack(spacing: 1) {
        HStack(spacing: 4) {
          Text(model.name(of: agent)).font(.subheadline.weight(.semibold)).lineLimit(1)
          if !others.isEmpty { Image(systemName: "chevron.down").font(.system(size: 9, weight: .bold)).foregroundStyle(look.faint) }
        }
        Text(place(agent)).font(.caption2).foregroundStyle(look.dim).lineLimit(1)
      }
      .foregroundStyle(look.text)
      // between the back button and the two at the right
      .frame(maxWidth: 190)
    }
    .accessibilityIdentifier("agent-switch")
  }

  /// What the agent said in the turn that ends with row `i`, when one ends there: the text its copy button takes.
  private func reply(endingAt i: Int, in items: [ChatItem], working: Bool) -> String? {
    guard items[i].kind != "user", i == items.count - 1 ? !working : items[i + 1].kind == "user" else { return nil }
    var said: [String] = []
    for item in items[...i].reversed() {
      if item.kind == "user" { break }
      if item.kind == "assistant" { said.insert(item.text, at: 0) }
    }
    return said.isEmpty ? nil : said.joined(separator: "\n\n")
  }

  @ViewBuilder
  private func conversation(_ agent: Agent, _ here: OpenAgents.Open) -> some View {
    let session = here.session
    let items = session.items
    let working = agent.status == "working" || agent.status == "starting"
    ScrollViewReader { proxy in
      ScrollView {
        LazyVStack(alignment: .leading, spacing: 14) {
          if !session.loaded {
            ProgressView().frame(maxWidth: .infinity).padding(.top, 40)
          } else if items.isEmpty, session.outbox.isEmpty {
            Text(agent.transcriptPath == nil ? "Nothing to read yet. Its conversation shows up here once it has started; its terminal shows it as it is." : "No messages yet.")
              .font(.subheadline).foregroundStyle(look.dim).frame(maxWidth: .infinity).padding(.top, 40).padding(.horizontal, 24).multilineTextAlignment(.center)
          }
          ForEach(Array(items.enumerated()), id: \.element.id) { i, item in
            let whole = reply(endingAt: i, in: items, working: working)
            ChatRow(item: item, last: i == items.count - 1 && whole == nil).id(item.id)
            if let whole { ReplyFoot(text: whole, at: item.at) }
          }
          ForEach(session.outbox) { out in
            ChatRow(item: ChatItem(id: out.id.uuidString, kind: "user", text: out.text), pending: true).id(out.id.uuidString)
          }
          Color.clear.frame(height: 1).id("end")
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 12)
      }
      .defaultScrollAnchor(.bottom)
      .scrollDismissesKeyboard(.interactively)
      // the box floats over the conversation, which scrolls on under its glass
      .safeAreaInset(edge: .bottom, spacing: 0) {
        VStack(spacing: 8) {
          if let panel = session.panel, !(here.prompt.picking && panel.model != nil) {
            PanelCard(panel: panel, answering: here.prompt.answering != nil, press: { keys in Task { try? await session.press(keys) } }, terminal: { terminal = true }) {
              here.prompt.answering = panel.text.last ?? "the question"
              typing = true
            }
          }
          PromptBox(model: model, here: here, typing: $typing, terminal: { terminal = true })
        }
      }
      // at the end, stay at the end as rows come; scrolled up to read, stay where the reader is
      .onScrollGeometryChange(for: Bool.self) { $0.contentOffset.y + $0.containerSize.height >= $0.contentSize.height - 120 } action: { _, now in atEnd = now }
      // a call joining the folded row at the end changes its count, not its id
      .onChange(of: items.last.map { "\($0.id) \($0.items?.count ?? 0)" }) { if atEnd { proxy.scrollTo("end", anchor: .bottom) } }
      .onChange(of: session.outbox.count) { withAnimation { proxy.scrollTo("end", anchor: .bottom) } }
      .onChange(of: session.panel) { if atEnd { withAnimation { proxy.scrollTo("end", anchor: .bottom) } } }
      // the question that took a typed answer is gone: what is written is a message again
      .onChange(of: session.panel?.options.contains { $0.answer != nil } ?? false) { _, open in if !open { here.prompt.answering = nil } }
      // a question of the agent's that comes up puts the keyboard away, so all of it shows (not /model's list, which was asked for)
      .onChange(of: session.panel?.state == "question" && session.panel?.model == nil) { _, up in if up, here.prompt.answering == nil { typing = false } }
      .onChange(of: typing) { if typing { withAnimation { proxy.scrollTo("end", anchor: .bottom) } } }
    }
  }
}

/// The box a message to the agent is written in, on glass: what the agent is doing and its model
/// above the text, the keyboard's button at its left, send at its right. Typing a slash offers
/// Claude Code's commands. A stopped session is started again by what is sent to it, and a
/// message sent in the middle of a turn waits here, queued, until the turn is over.
struct PromptBox: View {
  let model: AppModel
  let here: OpenAgents.Open
  var typing: FocusState<Bool>.Binding
  /// opens the agent's terminal; none where there is none to open (over its plots, its review)
  var terminal: (() -> Void)?
  var sent: () -> Void = {}
  @Environment(\.look) private var look
  @State private var sending = false
  @State private var failure: Notice?

  var body: some View {
    @Bindable var draft = here.prompt
    let agent = model.agent(here.session.key)
    let offered = here.session.slash(draft.text)
    VStack(alignment: .leading, spacing: 6) {
      if !offered.isEmpty {
        VStack(alignment: .leading, spacing: 0) {
          ForEach(offered) { command in
            Button { here.prompt.text = command.name + " " } label: {
              HStack(spacing: 10) {
                Text(command.name).font(.subheadline.monospaced()).foregroundStyle(look.accent).lineLimit(1)
                Text(command.about).font(.caption).foregroundStyle(look.dim).lineLimit(1)
                Spacer(minLength: 0)
              }
              .padding(.vertical, 6)
              .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("slash-\(command.name)")
          }
        }
        .padding(.horizontal, 4)
      }
      ForEach(here.session.queued) { out in
        // written in the middle of a turn: typed into the agent once the turn is over, until then taken back by the cross
        HStack(alignment: .firstTextBaseline, spacing: 8) {
          Image(systemName: "clock.arrow.circlepath").font(.caption).foregroundStyle(look.accent)
          Text(out.text).font(.footnote).foregroundStyle(look.text).lineLimit(2)
          Spacer(minLength: 4)
          Button("Take it back", systemImage: "xmark.circle.fill") { here.session.unqueue(out.id) }
            .labelStyle(.iconOnly).foregroundStyle(look.dim).accessibilityIdentifier("unqueue")
        }
        .padding(.horizontal, 6)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("queued")
      }
      if !here.session.queued.isEmpty {
        Text(here.session.queueProblem.map { "Not sent yet: \($0)" } ?? "Sent when its turn is over, or when you leave Kuna.").font(.caption2).foregroundStyle(here.session.queueProblem == nil ? look.faint : look.danger).padding(.horizontal, 6)
      }
      if let agent {
        StatusLine(agent: agent, here: here, terminal: terminal)
      }
      if let question = draft.answering {
        HStack(alignment: .firstTextBaseline, spacing: 6) {
          Image(systemName: "arrowshape.turn.up.left.fill")
          Text("Your answer to “\(question)”").lineLimit(2)
          Spacer(minLength: 4)
          Button("Not an answer", systemImage: "xmark.circle.fill") { draft.answering = nil }.labelStyle(.iconOnly).foregroundStyle(look.dim)
        }
        .font(.footnote.weight(.semibold)).foregroundStyle(look.waiting).padding(.horizontal, 6)
        .accessibilityElement(children: .combine).accessibilityIdentifier("answering")
      }
      HStack(alignment: .bottom, spacing: 8) {
        Button(typing.wrappedValue ? "Hide the keyboard" : "Show the keyboard", systemImage: typing.wrappedValue ? "keyboard.chevron.compact.down" : "keyboard") { typing.wrappedValue.toggle() }
          .labelStyle(.iconOnly).foregroundStyle(look.dim).frame(width: 34, height: 36).accessibilityIdentifier("keyboard")
        TextField(draft.answering != nil ? "Your answer…" : agent?.status == "waiting" ? "It is waiting for you…" : "Message", text: $draft.text, axis: .vertical)
          .lineLimit(1...7).focused(typing).padding(.vertical, 8)
          .accessibilityIdentifier("message")
        Button { send(here.prompt.text) } label: {
          if sending { ProgressView().frame(width: 34, height: 34) } else { Image(systemName: "arrow.up.circle.fill").font(.system(size: 34)) }
        }
        .disabled(sending || draft.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
        .accessibilityLabel("Send")
        .accessibilityIdentifier("send")
      }
    }
    .padding(.horizontal, 10)
    .padding(.vertical, 8)
    .glassEffect(.regular, in: .rect(cornerRadius: 24))
    .padding(.horizontal, 10)
    .padding(.bottom, 8)
    .alert(item: $failure) { Alert(title: Text($0.title), message: Text($0.text)) }
  }

  private func send(_ text: String) {
    sending = true
    Task {
      do {
        var now = true
        if here.prompt.answering != nil {
          try await here.session.answer(text)
          here.prompt.answering = nil
        } else {
          now = try await here.session.send(text)
        }
        Haptic.play(.sent)
        if here.prompt.text == text { here.prompt.text = "" }
        // queued, the box stays to show it (and take it back)
        if now { sent() }
      } catch {
        failure = Notice(title: "Not sent", text: error.localizedDescription)
      }
      sending = false
    }
  }
}

/// The prompt over an agent's plots or its review: shown and hidden by `PromptButton`, the text
/// stays while it is hidden and is the same one as in the conversation. The keyboard comes up
/// with its own button, not by itself: what is being looked at stays in view.
struct PromptDrawer: View {
  let model: AppModel
  let here: OpenAgents.Open
  @FocusState private var typing: Bool

  var body: some View {
    if here.prompt.shown {
      PromptBox(model: model, here: here, typing: $typing, terminal: nil, sent: { here.prompt.shown = false })
    }
  }
}

/// Shows and hides the prompt; filled while something is written in it.
struct PromptButton: View {
  let here: OpenAgents.Open

  var body: some View {
    Button(here.prompt.shown ? "Hide the prompt" : "Write to the agent", systemImage: here.prompt.text.isEmpty ? "square.and.pencil" : "square.and.pencil.circle.fill") {
      if here.prompt.shown { hideKeyboard() }
      here.prompt.shown.toggle()
    }
    .labelStyle(.iconOnly)
    .accessibilityIdentifier("prompt-toggle")
  }
}

/// How long the agent's context is out of its window (`66k / 200k`), with a meter in the colour
/// of its level: faint while short, amber when long, red near where Claude Code compacts.
struct ContextMeter: View {
  let context: ContextInfo
  @Environment(\.look) private var look

  var body: some View {
    let color = context.level == "ok" ? look.faint : context.level == "full" ? look.danger : look.waiting
    HStack(spacing: 5) {
      Capsule().fill(color.opacity(0.25)).frame(width: 26, height: 4)
        .overlay(alignment: .leading) { Capsule().fill(color).frame(width: 26 * min(1, max(0.04, context.pct / 100))) }
      Text(context.length ?? "\(Int(context.pct))%").font(.caption.monospacedDigit()).foregroundStyle(context.level == "ok" ? look.dim : color).lineLimit(1).fixedSize()
    }
    .accessibilityElement(children: .ignore)
    .accessibilityLabel("Context \(context.length ?? "\(Int(context.pct))%") tokens")
    .accessibilityIdentifier("context")
  }
}

/// What the agent is doing right now, its model (a tap lists the models to change to), and how
/// full its context is.
private struct StatusLine: View {
  let agent: Agent
  let here: OpenAgents.Open
  var terminal: (() -> Void)?
  @Environment(\.look) private var look

  var body: some View {
    @Bindable var draft = here.prompt
    let details = here.session.details
    HStack(spacing: 8) {
      if agent.status == "working" || agent.status == "starting" { ProgressView().controlSize(.mini) } else { StatusDot(status: agent.status, size: 8) }
      Text(words).font(.footnote).foregroundStyle(agent.status == "waiting" ? look.waiting : look.dim).lineLimit(1)
      Spacer(minLength: 4)
      if agent.status == "waiting", let terminal {
        Button("Terminal", action: terminal).font(.footnote.weight(.semibold)).lineLimit(1).fixedSize().buttonStyle(.bordered).controlSize(.small).tint(look.waiting).accessibilityIdentifier("answer-terminal")
      }
      if let model = agent.modelName ?? details?.model {
        Button {
          modelsLog.debug("model tapped")
          draft.picking = true
        } label: {
          HStack(spacing: 3) {
            // the model and how hard it thinks (the effort of its last reply), as the Mac's chip
            Text([model, details?.effort].compactMap { $0 }.joined(separator: " · ")).lineLimit(1)
            Image(systemName: "chevron.up.chevron.down").font(.system(size: 8, weight: .bold))
          }
          .font(.footnote).foregroundStyle(look.dim)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("model-menu")
        .popover(isPresented: $draft.picking) {
          ModelList(session: here.session, host: agent.host, mode: details?.permissionMode ?? agent.permissionMode, terminal: terminal) { draft.picking = false }
            .environment(\.look, look).presentationCompactAdaptation(.popover)
        }
        // put away with the list still on the agent's screen: Esc closes it there
        .onChange(of: draft.picking) { _, up in
          if !up, here.session.panel?.model != nil { Task { try? await here.session.press("\u{1b}") } }
        }
      }
      if let context = agent.context ?? details?.context { ContextMeter(context: context) }
    }
    .padding(.horizontal, 6)
    .padding(.top, 2)
    .frame(maxWidth: .infinity, alignment: .leading)
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("status-line")
  }

  private var words: String {
    if agent.status == "waiting" { return agent.needs ?? "waiting for you" }
    return agent.doing == agent.status ? statusWord(agent) : agent.doing
  }
}

/// The models to change to, by name: Claude Code's own list, which /model draws on the agent's
/// screen and the app reads off it. Until it is read, the list last read on the same host is shown:
/// a model tapped there is picked once the screen has its row, with the screen's own keys. A tap
/// changes the model of this session; the effort is changed with the two arrows; the list unfolds
/// as Claude Code's does.
private struct ModelList: View {
  let session: AgentSession
  let host: String
  let mode: String?
  var terminal: (() -> Void)?
  let close: () -> Void
  @Environment(\.look) private var look
  @State private var problem: String?
  /// the list was on the screen: gone again, a model was picked
  @State private var seen = false
  /// the list last read on this host, shown until the screen's is there
  @State private var remembered: Panel?
  /// a row of the remembered list was tapped: picked once the screen shows it
  @State private var pending: String?
  /// /model was typed
  @State private var typed = false

  var body: some View {
    let live = session.panel.flatMap { $0.model == nil ? nil : $0 }
    VStack(alignment: .leading, spacing: 10) {
      HStack {
        Text("Model").font(.headline).foregroundStyle(look.bright)
        Spacer(minLength: 0)
        if live == nil, remembered != nil, problem == nil { ProgressView().controlSize(.mini) }
      }
      if let panel = live ?? (problem == nil ? remembered : nil) {
        ScrollView {
          VStack(spacing: 2) {
            ForEach(Array(panel.options.enumerated()), id: \.offset) { i, option in
              Button {
                // only keys read off the screen are pressed: a remembered row waits for it
                if live != nil { press(option.keys) } else { pending = option.label }
              } label: {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                  VStack(alignment: .leading, spacing: 2) {
                    Text(option.label).font(.subheadline.weight(.medium)).foregroundStyle(look.text)
                    if !option.detail.isEmpty { Text(option.detail).font(.caption).foregroundStyle(look.dim).multilineTextAlignment(.leading) }
                  }
                  Spacer(minLength: 0)
                  if pending == option.label {
                    ProgressView().controlSize(.mini)
                  } else if option.checked {
                    Image(systemName: "checkmark").font(.footnote.weight(.bold)).foregroundStyle(look.accent)
                  }
                }
                .padding(.vertical, 7).padding(.horizontal, 8).contentShape(Rectangle())
              }
              .buttonStyle(.plain)
              .accessibilityIdentifier("model-option-\(i + 1)")
            }
          }
        }
        .frame(maxHeight: 340)
        if let effort = live?.model?.effort {
          HStack(spacing: 10) {
            Text(effort).font(.subheadline).foregroundStyle(look.text)
            Spacer(minLength: 0)
            Button("Less effort", systemImage: "minus") { press("\u{1b}[D") }.accessibilityIdentifier("effort-less")
            Button("More effort", systemImage: "plus") { press("\u{1b}[C") }.accessibilityIdentifier("effort-more")
          }
          .labelStyle(.iconOnly).buttonStyle(.bordered).controlSize(.small).padding(.horizontal, 8)
        }
        Text("For this session.").font(.caption2).foregroundStyle(look.faint).padding(.horizontal, 8)
      }
      if let problem {
        Text(problem).font(.subheadline).foregroundStyle(look.dim)
        if let terminal {
          Button("Its terminal", systemImage: "apple.terminal") {
            close()
            terminal()
          }
          .buttonStyle(.bordered)
        }
      } else if live == nil, remembered == nil {
        ProgressView("Reading its models…").frame(maxWidth: .infinity).padding(.vertical, 18)
      }
      if let mode {
        Divider()
        // Shift+Tab goes to the input box, not to the list: Esc first
        Button("Mode: \(mode). Next (⇧Tab)", systemImage: "arrow.triangle.2.circlepath") {
          Task {
            if session.panel?.model != nil {
              try? await session.press("\u{1b}")
              try? await Task.sleep(for: .milliseconds(400))
            }
            try? await session.press("\u{1b}[Z")
          }
          close()
        }
        .font(.footnote).foregroundStyle(look.dim).buttonStyle(.plain).padding(.horizontal, 8).accessibilityIdentifier("next-mode")
      }
    }
    .padding(14)
    .frame(width: 310, alignment: .leading)
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("model-list")
    .task {
      modelsLog.debug("list up")
      remembered = Self.remembered(on: host)
      // a list left on the screen is the one to show; otherwise it is asked for
      if session.panel?.model == nil {
        do { try await session.command("/model") } catch { problem = error.localizedDescription }
        typed = problem == nil
        if Task.isCancelled { return closeWhenDrawn() }
      }
      try? await Task.sleep(for: .seconds(10))
      if !seen, problem == nil { problem = "Its list of models did not show up. Its terminal shows why." }
    }
    // over the plots or the review nothing else reads the agent's screen
    .task { await session.watchScreen() }
    .onDisappear { if typed, !seen { closeWhenDrawn() } }
    .onChange(of: live, initial: true) { _, now in
      guard let now else {
        // gone for good, not only between two frames: a model was picked
        if seen { Task { try? await Task.sleep(for: .milliseconds(300)); if session.panel?.model == nil { close() } } }
        return
      }
      if !seen { modelsLog.debug("list read off the screen") }
      seen = true
      Self.remember(now, on: host)
      if let label = pending {
        pending = nil
        if let row = now.options.first(where: { $0.label == label }) { press(row.keys) }
      }
    }
  }

  private func press(_ keys: String) {
    Task { try? await session.press(keys) }
  }

  /// Put away with /model typed and its list not read yet: Esc closes it on the screen once it is there.
  private func closeWhenDrawn() {
    let session = session
    Task {
      for _ in 0..<60 where session.panel?.model == nil { try? await Task.sleep(for: .milliseconds(50)) }
      if session.panel?.model != nil { try? await session.press("\u{1b}") }
    }
  }

  /// The list of models last read on a host, without what was only its session's (the `❯`, the tick, the keys).
  static func remembered(on host: String) -> Panel? {
    UserDefaults.standard.data(forKey: "models.\(host)").flatMap { try? JSONDecoder().decode(Panel.self, from: $0) }
  }

  static func remember(_ panel: Panel, on host: String) {
    var kept = panel
    kept.options = panel.options.map { option in
      var row = option
      (row.keys, row.current, row.checked) = ("", false, false)
      return row
    }
    if let data = try? JSONEncoder().encode(kept) { UserDefaults.standard.set(data, forKey: "models.\(host)") }
  }
}

/// A question or a panel of Claude Code's (a permission, the agent's own question, /model), read
/// off its screen: what it says, and its rows to tap. A question is set apart in the colour of
/// waiting, the screen's `❯` row is outlined, ticked boxes are filled, and what a tap sent is said
/// under the rows. The questions of a set show as tabs, answered or not, ending in the review.
private struct PanelCard: View {
  let panel: Panel
  /// its answer is being typed in the prompt box: only the question shows, over it
  let answering: Bool
  let press: (String) -> Void
  let terminal: () -> Void
  /// "Type something." was tapped: the prompt box takes the answer
  let type: () -> Void
  @Environment(\.look) fileprivate var look
  /// what the last tap sent, said until the next one
  @State private var sent: String?

  private var question: Bool { panel.state == "question" && panel.model == nil }
  private var boxes: Bool { panel.options.contains { $0.box == true } }

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      if question {
        Label(title, systemImage: panel.review != nil ? "checklist" : panel.tabs != nil ? "questionmark.bubble.fill" : "exclamationmark.bubble.fill")
          .font(.caption.weight(.bold)).foregroundStyle(look.waiting).textCase(.uppercase)
          .accessibilityIdentifier("panel-kind")
      }
      if let tabs = panel.tabs, tabs.count > 1 { tabRow(tabs) }
      // the list of models says above its rows how Enter saves the pick, which a tap here does not do
      let text = panel.model == nil ? panel.text : Array(panel.text.prefix(1))
      ForEach(Array(text.enumerated()), id: \.offset) { i, line in
        Text(line).font(i == text.count - 1 ? (question ? .headline : .subheadline.weight(.semibold)) : .footnote).foregroundStyle(i == text.count - 1 ? look.bright : look.dim)
      }
      if let review = panel.review { answers(review) }
      // as tall as its rows; a long list scrolls
      if answering {
        EmptyView()
      } else if panel.options.count > 6 {
        ScrollView { rows }.frame(maxHeight: 300)
      } else {
        rows
      }
      if let sent {
        Label(sent, systemImage: "checkmark.circle.fill").font(.caption.weight(.medium)).foregroundStyle(look.green).accessibilityIdentifier("panel-sent")
      }
      HStack(spacing: 8) {
        Text(panel.model == nil ? panel.hint.joined(separator: " ") : "For this session.").font(.caption2).foregroundStyle(look.faint).lineLimit(2)
        Spacer(minLength: 0)
        if let tabs = panel.tabs, tabs.count > 1 {
          Button("Previous question", systemImage: "chevron.left") { press("\u{1b}[D") }.accessibilityIdentifier("panel-previous")
          Button("Next question", systemImage: "chevron.right") { press("\u{1b}[C") }.accessibilityIdentifier("panel-next")
        }
        Button("esc") { press("\u{1b}") }.font(.footnote.monospaced()).labelStyle(.titleOnly).accessibilityLabel("Escape")
        Button("Its terminal", systemImage: "apple.terminal", action: terminal)
      }
      .labelStyle(.iconOnly).buttonStyle(.bordered).controlSize(.small)
    }
    .padding(12)
    .background(look.waiting.opacity(question ? 0.12 : 0), in: RoundedRectangle(cornerRadius: 24, style: .continuous))
    .glassEffect(.regular, in: .rect(cornerRadius: 24))
    .overlay(RoundedRectangle(cornerRadius: 24, style: .continuous).strokeBorder(look.waiting.opacity(question ? 0.9 : 0), lineWidth: 1.5))
    .padding(.horizontal, 10)
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("panel")
  }

  private var title: String {
    if panel.review != nil { return "Check your answers" }
    if panel.tabs != nil { return boxes ? "It asks you · tick any" : "It asks you" }
    return "It waits for your answer"
  }

  /// the questions of a set, answered ones ticked; on the review, Submit is where the screen is
  private func tabRow(_ tabs: [PanelTab]) -> some View {
    ScrollView(.horizontal, showsIndicators: false) {
      HStack(spacing: 6) {
        ForEach(Array(tabs.enumerated()), id: \.offset) { i, tab in
          let last = i == tabs.count - 1
          let here = last && panel.review != nil
          Label(tab.label, systemImage: last ? "paperplane.fill" : tab.done ? "checkmark.circle.fill" : "circle")
            .font(.caption.weight(.semibold)).lineLimit(1)
            .foregroundStyle(here ? look.ground : tab.done ? look.green : look.dim)
            .padding(.horizontal, 9).padding(.vertical, 4)
            .background(here ? look.accent : look.raised, in: Capsule())
            .accessibilityIdentifier("panel-tab-\(i + 1)")
        }
      }
    }
  }

  /// a set's answers before they are sent
  private func answers(_ review: [PanelAnswer]) -> some View {
    VStack(alignment: .leading, spacing: 6) {
      ForEach(Array(review.enumerated()), id: \.offset) { _, a in
        VStack(alignment: .leading, spacing: 1) {
          Text(a.question).font(.footnote).foregroundStyle(look.dim)
          Text("→ \(a.answer)").font(.subheadline.weight(.semibold)).foregroundStyle(look.green)
        }
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .padding(10)
    .background(look.raised, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
    .accessibilityElement(children: .combine)
    .accessibilityIdentifier("panel-review")
  }

  private var rows: some View {
    VStack(spacing: 6) {
      ForEach(Array(panel.options.enumerated()), id: \.offset) { i, option in
        Button { tap(option) } label: { row(option) }
          .buttonStyle(.plain)
          .accessibilityLabel(option.answer != nil && option.label.isEmpty ? "Type something" : option.label)
          .accessibilityValue(option.box == true ? (option.checked ? "ticked" : "not ticked") : option.current ? "selected" : "")
          .accessibilityIdentifier("panel-option-\(i + 1)")
      }
    }
  }

  private func tap(_ option: PanelOption) {
    if option.answer != nil { return type() }
    press(option.keys)
    Haptic.play(.sent)
    sent = option.send == true ? "Sent" : option.box == true ? "\(option.checked ? "Unticked" : "Ticked") “\(option.label)”" : "Picked “\(option.label)”"
  }

  private func row(_ option: PanelOption) -> some View {
    let send = option.send == true
    let typed = option.answer != nil
    let ticked = option.box == true && option.checked
    return HStack(alignment: .firstTextBaseline, spacing: 9) {
      Group {
        if option.box == true {
          Image(systemName: option.checked ? "checkmark.square.fill" : "square").foregroundStyle(option.checked ? look.green : look.dim)
        } else if send {
          Image(systemName: "paperplane.fill").foregroundStyle(look.ground)
        } else if typed {
          Image(systemName: "pencil").foregroundStyle(look.accent)
        } else {
          Image(systemName: "chevron.right").foregroundStyle(look.accent).opacity(option.current ? 1 : 0)
        }
      }
      .font(.subheadline.weight(.semibold)).frame(width: 18)
      VStack(alignment: .leading, spacing: 2) {
        if typed && option.label.isEmpty {
          Text("Type something…").font(.subheadline.weight(.medium)).italic().foregroundStyle(look.dim)
        } else {
          Text(option.label).font(.subheadline.weight(send ? .bold : .medium)).foregroundStyle(send ? look.ground : look.text).multilineTextAlignment(.leading)
        }
        if typed { Text(option.label.isEmpty ? "Your own answer" : "Your own answer · tap to change it").font(.caption).foregroundStyle(look.dim) }
        if !option.detail.isEmpty { Text(option.detail).font(.caption).foregroundStyle(look.dim).multilineTextAlignment(.leading) }
      }
      Spacer(minLength: 0)
      if option.checked, option.box != true { Image(systemName: "checkmark").font(.footnote.weight(.bold)).foregroundStyle(look.accent) }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .padding(.horizontal, 12).padding(.vertical, 9)
    .background(send ? look.accent : look.raised.tint(ticked ? look.green : look.accent, ticked ? 0.16 : option.current ? 0.2 : 0), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
    // the row the screen's ❯ is on
    .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(look.accent.opacity(option.current && !send ? 0.9 : 0), lineWidth: 1.5))
    .contentShape(Rectangle())
  }
}

/// Under a reply of the agent's, where its turn ends: a button that copies all it said in the
/// turn, when it said it, and a line that sets the turn apart from the next.
private struct ReplyFoot: View {
  let text: String
  let at: Double?
  @Environment(\.look) private var look

  var body: some View {
    HStack(spacing: 8) {
      CopyButton(text: text, label: "Copy the reply").accessibilityIdentifier("copy-reply")
      if let at { Text(clock(at)).font(.caption2.monospacedDigit()).foregroundStyle(look.faint).accessibilityIdentifier("chat-time") }
      Rectangle().fill(look.line.opacity(0.7)).frame(height: 1)
    }
    .padding(.top, -6)
  }
}

/// One row of the conversation. Each colour says one thing, as in the terminal: yours on the
/// accent, what was run or changed by what kind of work it is, green done, red failed, amber
/// a limit or a question for you.
private struct ChatRow: View {
  let item: ChatItem
  var pending = false
  /// the conversation's last row, in a turn that is not over
  var last = false
  @Environment(\.look) private var look
  @State private var unfolded = false

  var body: some View {
    let yours = item.kind == "user"
    VStack(alignment: yours ? .trailing : .leading, spacing: 4) {
      row
      // when you wrote, and when the last thing in the conversation was said
      if yours || last, let at = item.at {
        Text(clock(at)).font(.caption2.monospacedDigit()).foregroundStyle(look.faint).padding(.horizontal, yours ? 6 : 0).accessibilityIdentifier("chat-time")
      }
    }
    .frame(maxWidth: .infinity, alignment: yours ? .trailing : .leading)
  }

  @ViewBuilder
  private var row: some View {
    switch item.kind {
    case "user":
      HStack {
        Spacer(minLength: 44)
        SelectableText(item.text, font: item.text.hasPrefix("/") ? .monospacedSystemFont(ofSize: UIFont.preferredFont(forTextStyle: .body).pointSize, weight: .regular) : .preferredFont(forTextStyle: .body), color: look.bright)
          .padding(.horizontal, 13).padding(.vertical, 9)
          .background(look.raised.tint(look.accent, 0.3), in: RoundedRectangle(cornerRadius: 17, style: .continuous))
          .opacity(pending ? 0.55 : 1)
      }
      .padding(.top, 6)
    case "assistant":
      MarkdownText(item.text).frame(maxWidth: .infinity, alignment: .leading)
    case "limit": banner("hourglass", "Usage limit", look.waiting)
    case "error": banner("exclamationmark.triangle.fill", "The request failed", look.danger)
    case "thinking":
      VStack(alignment: .leading, spacing: 6) {
        Button { unfolded.toggle() } label: {
          HStack(spacing: 6) {
            Image(systemName: "chevron.right").font(.caption2.weight(.bold)).rotationEffect(.degrees(unfolded ? 90 : 0))
            Text("Thinking").font(.footnote.weight(.medium))
            if !unfolded { Text(item.text.prefix(80).replacingOccurrences(of: "\n", with: " ")).font(.footnote).italic().lineLimit(1).opacity(0.7) }
          }
          .foregroundStyle(look.dim)
        }
        .buttonStyle(.plain)
        if unfolded {
          SelectableText(item.text, font: .preferredFont(forTextStyle: .footnote).with(.traitItalic), color: look.dim).padding(.leading, 12)
            .overlay(alignment: .leading) { Rectangle().fill(look.line).frame(width: 2) }
        }
      }
    case "tools":
      // several calls in a row: one line that unfolds; a failed or running one stays in view folded
      VStack(alignment: .leading, spacing: 8) {
        Button { unfolded.toggle() } label: {
          HStack(alignment: .firstTextBaseline, spacing: 7) {
            stateMark
            Text(item.text).font(.system(size: 12.5, weight: .medium, design: .monospaced)).foregroundStyle(look.text).lineLimit(2).multilineTextAlignment(.leading)
            Image(systemName: "chevron.right").font(.caption2.weight(.bold)).foregroundStyle(look.faint).rotationEffect(.degrees(unfolded ? 90 : 0))
          }
          .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("chat-tools")
        let shown = (item.items ?? []).filter { unfolded || ($0.kind == "tool" && $0.state != "done") }
        if !shown.isEmpty {
          VStack(alignment: .leading, spacing: 8) {
            ForEach(shown) { ChatRow(item: $0) }
          }
          .padding(.leading, 12)
          .overlay(alignment: .leading) { Rectangle().fill(look.line).frame(width: 2) }
          .padding(.leading, 5)
        }
      }
    case "tool":
      HStack(alignment: .firstTextBaseline, spacing: 7) {
        stateMark
        Text(item.tool ?? "tool").font(.system(size: 12.5, weight: .semibold, design: .monospaced)).foregroundStyle(item.state == "error" ? look.danger : work)
        Text(item.text).font(.system(size: 12.5, design: .monospaced)).foregroundStyle(item.state == "error" ? look.danger.opacity(0.85) : look.dim).lineLimit(1).truncationMode(.middle)
      }
      .accessibilityElement(children: .combine)
    case "question":
      VStack(alignment: .leading, spacing: 9) {
        Label(item.tool == "Plan" ? "It proposes a plan" : "It asks", systemImage: item.tool == "Plan" ? "list.bullet.clipboard" : "questionmark.bubble")
          .font(.footnote.weight(.semibold)).foregroundStyle(item.state == "running" ? look.waiting : look.dim)
        MarkdownText(item.text)
        // once answered, what the answer was (src/shared/chat.ts keeps only it)
        if item.state == "error" {
          Text("Not answered").font(.subheadline).foregroundStyle(look.dim)
        } else {
          ForEach(Array((item.options ?? []).enumerated()), id: \.offset) { i, option in
            Text(item.state == "running" ? "\(i + 1). \(option)" : "→ \(option)").font(.subheadline.weight(item.state == "running" ? .regular : .semibold)).foregroundStyle(item.state == "running" ? look.text : look.green)
          }
        }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
      .padding(12)
      .background(look.panel, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
      .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(item.state == "running" ? look.waiting.opacity(0.6) : look.line))
    default:
      HStack(spacing: 10) {
        Rectangle().fill(look.line).frame(height: 1)
        Text(item.text).font(.caption).foregroundStyle(look.dim).fixedSize()
        Rectangle().fill(look.line).frame(height: 1)
      }
      .padding(.vertical, 2)
    }
  }

  /// a call's (or a run of calls') state: a red cross failed, a green tick done, dots running
  private var stateMark: some View {
    Group {
      switch item.state {
      case "error": Image(systemName: "xmark").foregroundStyle(look.danger)
      case "done": Image(systemName: "checkmark").foregroundStyle(look.green)
      default: Image(systemName: "circle.dotted").foregroundStyle(look.working)
      }
    }
    .font(.caption2.weight(.bold)).frame(width: 12)
  }

  /// What Claude Code says in the agent's place, in the colour of what it means for you.
  private func banner(_ symbol: String, _ title: String, _ color: Color) -> some View {
    HStack(alignment: .firstTextBaseline, spacing: 10) {
      Image(systemName: symbol).foregroundStyle(color)
      VStack(alignment: .leading, spacing: 3) {
        Text(title).font(.footnote.weight(.semibold)).foregroundStyle(color)
        SelectableText(item.text, font: .preferredFont(forTextStyle: .subheadline), color: look.text)
      }
      Spacer(minLength: 0)
    }
    .padding(12)
    .background(look.panel.tint(color, 0.14), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
    .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(color.opacity(0.55)))
    .accessibilityIdentifier("chat-\(item.kind)")
  }

  /// a tool's name in the colour of its kind of work: green changes files, magenta runs a command, cyan hands work on, blue looks something up
  private var work: Color {
    switch item.tool ?? "" {
    case "Edit", "Write", "MultiEdit", "NotebookEdit": look.green
    case "Bash", "BashOutput", "KillShell": look.magenta
    case "Task", "Agent", "Workflow", "Skill": look.cyan
    case "Read", "Grep", "Glob", "WebFetch", "WebSearch", "ToolSearch": look.blue
    default: look.text
    }
  }
}
#endif
