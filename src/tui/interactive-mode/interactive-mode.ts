/**
 * The interactive mode: assembly + event dispatch, mirroring the shape of
 * pi's interactive-mode.ts (single event switch dispatching to components)
 * at a fraction of the size — everything pi-core-specific (extensions,
 * session trees, model registry, settings, auth) has no counterpart here.
 * Claude-specificity of *content* lives in src/view/element/ and
 * src/tui/transcript/; this file owns
 * keybindings and the AgentEvent → component dispatch.
 */

import {
  asEntryId,
  type EntryId,
  type NodeId,
  type SessionId,
} from "../../core/ids.ts";
import { DEFAULT_POLICY } from "../../view/presentation-policy/index.ts";
import {
  Container,
  getKeybindings,
  KeybindingsManager,
  Loader,
  Text,
  type TUI,
} from "@earendil-works/pi-tui";
import type {
  EffortLevel,
  ModelInfo,
  SDKControlInitializeResponse,
  SDKUserMessage,
  PermissionResult,
} from "@anthropic-ai/claude-agent-sdk";
import {
  allPendingAsks,
  isIdle,
  joinedPrompt,
  type PendingAsk,
  getCacheExpiryEstimateMs,
} from "../../core/agent-state/index.ts";
import {
  type AgentState,
  type AgentEvent,
  eventNodeId,
} from "../../core/protocol/index.ts";
import type { SessionEntry } from "../../core/session/file.ts";
import { readFileSync } from "node:fs";
import type { TreeNodeRef } from "../../core/tree/nodes.ts";
import type { ProtocolClient } from "../../core/protocol-client/index.ts";
import { findFd, TuiAutocompleteProvider } from "../autocomplete.ts";
import { EffortSelectorComponent } from "../components/effort-selector.ts";
import {
  FooterComponent,
  msUntilCacheTimeChanges,
} from "../components/footer.ts";
import { FooterDataProvider } from "../footer-data-provider.ts";
import { ModelSelectorComponent } from "../components/model-selector.ts";
import { PendingMessagesComponent } from "../components/pending-messages.ts";
import { PromptEditor } from "../components/prompt-editor.ts";
import {
  resolveTreePick,
  TreeSelectorComponent,
} from "../components/tree-selector.ts";
import {
  editFileInExternalEditor,
  editTextInExternalEditor,
  externalEditorCommand,
} from "../external-editor.ts";
import { VERSION } from "../../core/generated/version.ts";
import { eventNotices, userText } from "../../view/element/index.ts";
import {
  ResolutionBuffer,
  type ResolvedNode,
  type PendingAtSeedResolvedNode,
  type SubscriptionResolvedNode,
} from "../../core/resolution-buffer/index.ts";
import {
  type SessionTree,
  SessionTrees,
} from "../session-trees/session-trees.ts";
import { type ClauctlSettings } from "../../core/settings.ts";
import { Transcript, type Banner } from "../transcript/index.ts";
import { getEditorTheme, theme } from "../theme.ts";
import { mountParts } from "./layout.ts";
import { parseEffortCommand, parseModelCommand } from "./local-commands.ts";
import { nextPermissionMode } from "./permission-mode-cycle.ts";
import { effortLevelsOf } from "./effort-levels.ts";
import { editKeybindings, reloadKeybindings } from "./keybindings-commands.ts";
import {
  occupantComponent,
  type InputSlotOccupant,
} from "./input-slot-occupant.ts";
import { askPromptOccupant, type AskPromptHandlers } from "./ask-prompt.ts";
import {
  drawUnacknowledgedNotice,
  type UnacknowledgedNotice,
} from "./unacknowledged-notice.ts";

/** How an interactive session ended; attach.ts turns this into the exit
 *  message and code. */
export type InteractiveOutcome =
  | { kind: "detached" } // app.detach pressed; the agent keeps running
  | { kind: "shutdown"; reason: string } // daemon shutdown event received
  | { kind: "connectionLost" }; // socket closed unannounced (daemon crash)

export class InteractiveMode {
  readonly done: Promise<InteractiveOutcome>;
  private finish!: (outcome: InteractiveOutcome) => void;

  private readonly ui: TUI;
  private readonly client: ProtocolClient;
  /**
   * Seeded from the subscribe response and assigned the post-fold state the
   * client delivers with each live event — the client runs the same fold the
   * daemon does, so this always matches the daemon's state.
   */
  private agentState: AgentState;
  /** Pairs each resolved node with its events. */
  private readonly resolutionBuffer: ResolutionBuffer;
  /** Per-session resolved entries and trees, fed by the resolution
   *  buffer; the transcript and `/tree` read them instead of fetching. */
  private readonly sessionTrees: SessionTrees;
  /** Accepted prompts by stamped uuid, from `userMessageQueued` and the
   *  seed state; a dequeue takes its uuids out. */
  private readonly queuedPrompts = new Map<EntryId, SDKUserMessage>();
  /** Each dequeued run's joined prompt under its run key (`eventNodeId`),
   *  until the run's node resolves: what arrival rendering and a rebuild
   *  draw for the dequeue. */
  private readonly dequeuedPrompts = new Map<NodeId, SDKUserMessage>();
  private readonly chatContainer = new Container();
  private readonly pendingMessages = new PendingMessagesComponent();
  private readonly statusContainer = new Container();
  private readonly hintText = new Text("", 1, 0);
  private readonly loader: Loader;
  /** Lives across occupancies, so text typed before an ask survives it. */
  private readonly editor: PromptEditor;
  private readonly inputSlot = new Container();
  private inputSlotOccupant: InputSlotOccupant = { kind: "editor" };
  /** Plans edited via ctrl+g, by ask: a task's plan ask can lose the head
   *  to a newer main-agent ask and regain it later, edit intact. Cleared
   *  when no ask is pending. */
  private readonly planEdits = new Map<string, string>();
  private readonly askPromptHandlers: AskPromptHandlers;
  /** Git-branch data for the footer. The daemon always seeds cwd, so this
   *  is only undefined for a (theoretical) unseeded subscribe response —
   *  the footer then simply never shows a branch. */
  private readonly footerData: FooterDataProvider | undefined;
  private readonly footer: FooterComponent;
  /** The timer that fires when the footer's cache time next reads
   *  differently (`scheduleCacheTimeRender`). */
  private cacheTimeTimer: NodeJS.Timeout | undefined;

  /** All transcript content renders through this (recreated on reload). */
  private transcript: Transcript;
  /** The global manager set by runInteractive; also consulted by pi-tui's
   *  Editor and SelectList, so remaps apply everywhere at once. */
  private readonly keybindings: KeybindingsManager;
  /** ctrl+o / ctrl+t toggles, reapplied to recreated renderers. */
  private toolsExpanded = false;
  private showThinking = false;
  private readonly settings: ClauctlSettings;

  /** The startup warnings and the anomaly reports received since the
   *  user's last acknowledging interaction, in arrival order
   *  (docs/session-views.md, "Unacknowledged notices"). */
  private unacknowledgedNotices: UnacknowledgedNotice[];

  /** Between `sessionFileChanged` and `scanComplete` the transcript is
   *  blank and nothing renders live: the scan's entries and the query
   *  messages arriving meanwhile reach it through the rebuild at the end.
   *  A scan window opens during the subscription too (a rescan, a
   *  rollover), so subscription nodes resolve inside one. */
  private scanning = false;
  /** The nodes the event being handled has resolved so far in the session
   *  the transcript shows (`querySessionId`), for `updateTranscript`. Empty
   *  between events. */
  private newlyResolvedNodes: NewlyResolvedNode[] = [];

  private readonly autocomplete: TuiAutocompleteProvider;
  /** The token of the latest selector command whose fetch is in flight.
   *  Each command takes a fresh `{}`, distinct by identity from every
   *  other, so a fetch result mounts only while its token is still this
   *  one (a newer selector command replaces it; `/tree` and a mounted ask
   *  prompt clear it). A boolean could not tell a stale fetch from the
   *  current one. */
  private pendingSelectorRequest: object | undefined;

  constructor(
    ui: TUI,
    client: ProtocolClient,
    seedState: AgentState,
    historyEntries: readonly SessionEntry[],
    startupWarnings: string[],
    settings: ClauctlSettings,
  ) {
    this.ui = ui;
    this.client = client;
    this.agentState = seedState;
    this.keybindings = getKeybindings();
    this.settings = settings;
    this.unacknowledgedNotices = startupWarnings.map((text) => ({
      kind: "startupWarning",
      text,
    }));
    this.transcript = this.freshTranscript();
    this.sessionTrees = new SessionTrees(this.onInvalid);
    for (const { entryId, message } of seedState.queuedMessages) {
      this.queuedPrompts.set(entryId, message);
    }
    this.done = new Promise((resolve) => {
      this.finish = resolve;
    });

    this.loader = new Loader(
      ui,
      (text: string) => theme.fg("accent", text),
      (text: string) => theme.fg("dim", text),
    );
    this.editor = new PromptEditor(ui, getEditorTheme(), {
      interrupt: () => {
        // No ask can be pending while the editor occupies the slot.
        if (isIdle(this.agentState)) return false;
        this.interrupt();
        return true;
      },
      cyclePermissionMode: () => this.cyclePermissionMode(),
      editExternally: () => void this.openExternalPromptEditor(),
      onCleared: () => {
        this.hintText.setText(
          theme.fg(
            "dim",
            `detach with ${this.keybindings.getKeys("app.detach").join(", ")}`,
          ),
        );
        this.ui.requestRender();
      },
    });
    this.editor.onSubmit = (text: string) => this.submit(text);
    this.askPromptHandlers = {
      respond: (toolUseId, decision, feedback) =>
        this.sendPermissionResponse(toolUseId, decision, feedback),
      editText: (text) => this.editTextExternally(text),
      editPlan: (toolUseId, planFilePath) =>
        void this.openPlanEditor(toolUseId, planFilePath),
      // A pending ask is interruptible even with the main loop idle (a
      // background task's ask): the CLI aborts the ask and kills the task.
      interrupt: () => this.interrupt(),
    };

    if (seedState.cwd !== undefined) {
      this.footerData = new FooterDataProvider(seedState.cwd);
      this.footerData.onBranchChange(() => this.ui.requestRender());
    }
    this.footer = new FooterComponent(this.footerData, Date.now);

    this.inputSlot.addChild(this.editor);
    mountParts(ui, {
      chatContainer: this.chatContainer,
      statusContainer: this.statusContainer,
      pendingMessages: this.pendingMessages,
      inputSlot: this.inputSlot,
      hintText: this.hintText,
      footer: this.footer,
    });
    ui.setFocus(this.editor);
    ui.addInputListener((data) => this.handleGlobalKey(data));
    this.syncAskPrompt(seedState);

    // The seed state fills the pending area (the footer reads it via
    // syncActivity below).
    for (const entry of seedState.queuedMessages) {
      this.pendingMessages.add(
        entry.entryId,
        userText(entry.message.message.content),
      );
    }
    // At attach the startup warnings head the transcript, under the
    // welcome line.
    this.drawUnacknowledgedNotices();
    this.resolutionBuffer = new ResolutionBuffer(
      seedState,
      historyEntries,
      (sessionId, resolvedNode) => this.onResolvedNode(sessionId, resolvedNode),
      this.onInvalid,
    );
    this.drawTranscript();

    this.autocomplete = new TuiAutocompleteProvider(
      seedState.cwd ?? null,
      findFd(),
      () => {
        this.hintText.setText(
          theme.fg("dim", "install fd for @ file completion"),
        );
        this.ui.requestRender();
      },
    );
    this.editor.setAutocompleteProvider(this.autocomplete);
    // The command list arrives when this read resolves; until then the popup
    // shows only the local commands.
    void client.request({ type: "initialization-result" }).then(
      (data) => {
        const init = data as SDKControlInitializeResponse;
        this.autocomplete.setCommands(init.commands);
      },
      (error: unknown) => {
        this.transcript.addBanner({
          text: `command list fetch failed: ${String(error)}`,
        });
        this.ui.requestRender();
      },
    );

    this.syncActivity();
  }

  private resetTranscript(): void {
    this.chatContainer.clear();
    this.transcript = this.freshTranscript();
  }

  /** An empty transcript with the welcome line at its top, so it heads the
   *  scrollback whatever follows. The welcome line self-identifies the
   *  product (Agent SDK branding guidelines: our own branding, not Claude
   *  Code's). */
  private freshTranscript(): Transcript {
    const transcript = new Transcript(
      this.chatContainer,
      DEFAULT_POLICY,
      this.settings.showResolvedBoundary,
    );
    transcript.setCwd(this.agentState.cwd);
    transcript.setToolsExpanded(this.toolsExpanded);
    transcript.setCompactSummaryExpanded(this.toolsExpanded);
    transcript.setShowThinking(this.showThinking);
    transcript.addBanner({
      text: `Welcome to clauctl TUI ${theme.fg("dim", `v${VERSION}`)}`,
      color: "accent",
    });
    return transcript;
  }

  /** Replaces the transcript with a fresh one (`drawTranscript`), the
   *  unacknowledged notices at its bottom. */
  private rebuildTranscript(): void {
    this.resetTranscript();
    this.drawTranscript();
    this.drawUnacknowledgedNotices();
  }

  private drawUnacknowledgedNotices(): void {
    for (const unacknowledgedNotice of this.unacknowledgedNotices) {
      drawUnacknowledgedNotice(this.transcript, unacknowledgedNotice);
    }
  }

  /** The user acted on the session from this TUI, so has seen the notices
   *  on screen. Call before sending the action's request: an anomaly the
   *  action provokes arrives afterwards and is unacknowledged. Inside a
   *  scan window the transcript is blank and shows no notice, so nothing
   *  is acknowledged. */
  private acknowledgeNotices(): void {
    if (!this.scanning) {
      this.unacknowledgedNotices = [];
    }
  }

  /** Fills an empty transcript with the session `querySessionId` names:
   *  its display path from the session trees as the resolved part, then
   *  its pending events as they render on arrival. */
  private drawTranscript(): void {
    const { querySessionId } = this.agentState;
    if (querySessionId === undefined) {
      return;
    }
    const querySessionTree = this.sessionTrees.get(querySessionId);
    this.transcript.batch(() => {
      for (const ref of querySessionTree?.pathToLeaf() ?? []) {
        // pathToLeaf validated every path uuid against byEntryId, so the
        // lookup cannot miss.
        this.transcript.appendResolvedEntry(
          querySessionTree!.byEntryId.get(ref.entryId)!,
        );
      }
      for (const event of this.resolutionBuffer.pendingEvents(querySessionId)) {
        // A pending anomaly report is not replayed: the rebuild draws it
        // from `unacknowledgedNotices`, or not at all once acknowledged.
        if (event.kind !== "trackerAnomaly") {
          this.renderArrival(event);
        }
      }
    });
  }

  private readonly onInvalid = (message: string): void =>
    this.transcript.addBanner({ text: message });

  private fileSessionTree(): SessionTree | undefined {
    const { fileSessionId } = this.agentState;
    return fileSessionId === undefined
      ? undefined
      : this.sessionTrees.get(fileSessionId);
  }

  /** The prompt-text map: a queued prompt's message is kept until its
   *  dequeue, which joins its run's prompts under the run key. A run none
   *  of whose prompts this process held (queued before an attach whose
   *  seed lacked them) draws nothing until its entry resolves. */
  private trackPrompts(event: AgentEvent): void {
    if (event.kind === "userMessageQueued") {
      this.queuedPrompts.set(asEntryId(event.message.uuid!), event.message);
    } else if (event.kind === "userMessageDequeued") {
      const messages = event.entryIds.flatMap((entryId) => {
        const message = this.queuedPrompts.get(entryId);
        this.queuedPrompts.delete(entryId);
        return message === undefined ? [] : [message];
      });
      const prompt = joinedPrompt(messages);
      if (prompt !== undefined) {
        this.dequeuedPrompts.set(eventNodeId(event), prompt);
      }
    }
  }

  handleEvent(event: AgentEvent, state: AgentState): void {
    if (event.kind === "shutdown") {
      this.finish({ kind: "shutdown", reason: event.reason });
      return;
    }
    this.applyState(event, state);
    this.trackPrompts(event);
    // Arrival, then resolution: a node the event itself resolves moves
    // what the event just drew. A scan window draws nothing until its
    // rebuild.
    if (!this.scanning) {
      this.renderArrival(event);
    }
    if (event.kind === "trackerAnomaly") {
      // Listed inside a scan window too, where nothing is drawn: the
      // rebuild that closes the window draws it.
      this.unacknowledgedNotices.push({ kind: "trackerAnomaly", event });
    } else if (
      event.kind === "sdkFrame" &&
      event.frame.type === "conversation_reset" &&
      !this.scanning
    ) {
      // The frame's arrival emptied the transcript (`Transcript.append`).
      this.drawUnacknowledgedNotices();
    }
    this.resolutionBuffer.observe(event, state);
    const newlyResolvedNodes = this.newlyResolvedNodes;
    this.newlyResolvedNodes = [];
    this.updateTranscript(event, newlyResolvedNodes);
    this.ui.requestRender();
  }

  /** Brings the transcript up to date with one event. `event` is already
   *  drawn as an arrival. `newlyResolvedNodes` are the nodes it resolved in
   *  the session the transcript shows; they are already in the session
   *  trees. Exactly one case applies:
   *  - The event opens a scan window: the transcript goes blank.
   *  - The event falls inside a scan window: nothing is drawn.
   *  - The event closes a scan window, or a node moved the display path
   *    (`movesDisplayPath`): one rebuild from the trees.
   *  - Otherwise each node's items join the resolved part and are redrawn
   *    from its entry, which holds the canonical content (`stop_reason`,
   *    the persisted text). */
  private updateTranscript(
    event: AgentEvent,
    newlyResolvedNodes: readonly NewlyResolvedNode[],
  ): void {
    if (event.kind === "sessionFileChanged") {
      this.resetTranscript();
    } else if (this.scanning) {
      return;
    } else if (
      event.kind === "scanComplete" ||
      newlyResolvedNodes.some(movesDisplayPath)
    ) {
      this.rebuildTranscript();
    } else {
      for (const resolvedNode of newlyResolvedNodes) {
        this.transcript.resolve(resolvedNode);
      }
    }
  }

  /** The event's effects outside the transcript — the state itself, the
   *  scan gate, and the components that read the state: the pending area,
   *  the command list, the footer. */
  private applyState(event: AgentEvent, state: AgentState): void {
    this.agentState = state;
    this.syncAskPrompt(state);
    if (event.kind === "sessionFileChanged") {
      this.scanning = true;
    } else if (event.kind === "scanComplete") {
      this.scanning = false;
    }
    if (event.kind === "userMessageQueued") {
      this.pendingMessages.add(
        asEntryId(event.message.uuid!),
        userText(event.message.message.content),
      );
    } else if (event.kind === "userMessageDequeued") {
      this.pendingMessages.take(event.entryIds);
    } else if (event.kind === "contextChanged") {
      // An open selector keeps its now-stale tree; the warning tells the
      // attached user some other process changed the context under them.
      if (this.inputSlotOccupant.kind === "treeSelector") {
        this.inputSlotOccupant.selector.setWarning(
          "context changed while the tree selector is open",
        );
      }
    } else if (
      event.kind === "sdkFrame" &&
      event.frame.type === "system" &&
      event.frame.subtype === "commands_changed"
    ) {
      this.autocomplete.setCommands(event.frame.commands);
    }
    this.syncActivity();
  }

  /** What an event draws when it arrives, into the pending part: a query
   *  frame, a dequeued prompt, its notices (the render-once guard in the
   *  transcript keeps a message rendered from one stream from rendering
   *  again from the other). File-side content reaches the transcript
   *  through resolved nodes only (`updateTranscript`). A rebuild replays the pending events
   *  through it. */
  private renderArrival(event: AgentEvent): void {
    switch (event.kind) {
      case "userMessageDequeued": {
        // The dequeue's stream position is the correct transcript position.
        // No prompt when the run's node already resolved (its entry
        // rendered it) or this process never held its prompts.
        const prompt = this.dequeuedPrompts.get(eventNodeId(event));
        if (prompt !== undefined) {
          this.transcript.append(prompt);
        }
        break;
      }
      case "sdkFrame":
        if (
          event.frame.type !== "system" ||
          event.frame.subtype !== "commands_changed"
        ) {
          this.transcript.append(event.frame);
        }
        break;
      case "sessionAppended":
        this.transcript.append(event.message);
        break;
      case "compactSent":
      case "trackerAnomaly":
      case "permissionRequested":
      case "permissionResolved":
        this.transcript.addNotices(eventNotices(event), eventNodeId(event));
        break;
      // The CLI's interrupt marker renders an interrupt, from the session
      // file too, so a late attacher sees it (interruptMarkerText). The
      // transcript is rebuilt when a context change resolves, not when it
      // arrives: the display tree has not registered it yet.
      // An unknown frame shows as the anomaly notice that follows it.
      case "unknownSdkFrame":
      case "interruptSent":
      case "contextChanged":
      case "sessionEntry":
      case "userMessageQueued":
      case "controlApplied":
      case "querySessionChanged":
      case "sessionFileChanged":
      case "scanComplete":
      case "shutdown":
        break;
    }
  }

  /** Applies a resolved node to the session trees. A node resolved after
   *  the seed, in the session the transcript shows (`querySessionId`), is
   *  also kept for `updateTranscript`. */
  private onResolvedNode(
    sessionId: SessionId,
    resolvedNode: ResolvedNode,
  ): void {
    this.sessionTrees.apply(sessionId, resolvedNode);
    switch (resolvedNode.kind) {
      case "history":
        break;
      case "pendingAtSeed":
      case "subscription":
        this.dequeuedPrompts.delete(resolvedNode.id);
        if (sessionId === resolvedNode.state.querySessionId) {
          this.newlyResolvedNodes.push(resolvedNode);
        }
        break;
    }
  }

  private submit(text: string): void {
    if (text.trim() === "") {
      return;
    }
    this.editor.addToHistory(text);
    const modelCommand = parseModelCommand(text);
    if (modelCommand !== null) {
      if (modelCommand.model === undefined) {
        this.openModelSelector();
      } else {
        this.sendSetModel(modelCommand.model);
      }
      return;
    }
    const effortCommand = parseEffortCommand(text);
    if (effortCommand !== null) {
      this.handleEffortCommand(effortCommand.level);
      return;
    }
    if (/^\/tree(\s|$)/.test(text.trim())) {
      this.openTreeSelector();
      return;
    }
    if (/^\/keybindings(\s|$)/.test(text.trim())) {
      void editKeybindings(this.ui, this.keybindings).then((banners) =>
        this.addBanners(banners),
      );
      return;
    }
    if (/^\/reload-keybindings(\s|$)/.test(text.trim())) {
      this.addBanners(reloadKeybindings(this.keybindings));
      return;
    }
    this.acknowledgeNotices();
    // The queued echo comes back as a userMessageQueued event; nothing is
    // rendered here.
    void this.client
      .request({ type: "prompt", content: text })
      .catch((error: unknown) => {
        this.transcript.addBanner({ text: `prompt failed: ${String(error)}` });
        this.ui.requestRender();
      });
  }

  private addBanners(banners: readonly Banner[]): void {
    for (const banner of banners) this.transcript.addBanner(banner);
    this.ui.requestRender();
  }

  /** Edit the prompt text in the external editor: exit 0 replaces it,
   *  nonzero keeps it. Failures are reported as a banner. */
  private async openExternalPromptEditor(): Promise<void> {
    if (externalEditorCommand() === undefined) {
      this.transcript.addBanner({
        text: "set $EDITOR to edit the prompt",
        color: "warning",
      });
      this.ui.requestRender();
      return;
    }
    try {
      const edited = await editTextInExternalEditor(
        this.ui,
        this.editor.getText(),
      );
      if (edited !== undefined) {
        this.editor.setText(edited);
      }
    } catch (error) {
      this.transcript.addBanner({
        text: `external editor failed: ${String(error)}`,
        color: "error",
      });
      this.ui.requestRender();
    }
  }

  /** Text edited in the external editor; undefined when there is none or
   *  it fails, each reported as a banner. */
  private async editTextExternally(text: string): Promise<string | undefined> {
    if (externalEditorCommand() === undefined) {
      this.transcript.addBanner({
        text: "set $EDITOR to use an external editor",
        color: "warning",
      });
      this.ui.requestRender();
      return undefined;
    }
    try {
      return await editTextInExternalEditor(this.ui, text);
    } catch (error) {
      this.transcript.addBanner({
        text: `external editor failed: ${String(error)}`,
        color: "error",
      });
      this.ui.requestRender();
      return undefined;
    }
  }

  /** ctrl+g on the ExitPlanMode dialog: edit claude's plan file in place;
   *  exit 0 remounts the dialog showing the edited plan, which approval
   *  then sends as `updatedInput`. Failures are reported as a banner. */
  private async openPlanEditor(
    toolUseId: string,
    planFilePath: string,
  ): Promise<void> {
    const editorCommand = externalEditorCommand();
    if (editorCommand === undefined) {
      this.transcript.addBanner({
        text: "set $EDITOR to edit the plan",
        color: "warning",
      });
      this.ui.requestRender();
      return;
    }
    try {
      if (
        await editFileInExternalEditor(this.ui, editorCommand, planFilePath)
      ) {
        // A resolved ask does not regain an entry; only the displayed
        // prompt remounts (a head-losing ask shows the edit on regaining it).
        const asks = allPendingAsks(this.agentState);
        if (asks.some(({ request }) => request.toolUseId === toolUseId)) {
          this.planEdits.set(toolUseId, readFileSync(planFilePath, "utf8"));
        }
        const occupant = this.inputSlotOccupant;
        if (
          occupant.kind === "permissionPrompt" &&
          occupant.toolUseId === toolUseId
        ) {
          this.showAskPrompt(asks);
        }
      }
    } catch (error) {
      this.transcript.addBanner({
        text: `external editor failed: ${String(error)}`,
        color: "error",
      });
    }
    this.ui.requestRender();
  }

  private sendSetModel(model: string): void {
    // No optimistic footer update: it follows from the controlApplied event.
    void this.client
      .request({ type: "set-model", model })
      .catch((error: unknown) => {
        this.transcript.addBanner({
          text: `set-model failed: ${String(error)}`,
          color: "error",
        });
        this.ui.requestRender();
      });
  }

  private openModelSelector(): void {
    const token = {};
    this.pendingSelectorRequest = token;
    void this.client.request({ type: "supported-models" }).then(
      (data) => {
        if (this.pendingSelectorRequest !== token) return;
        this.pendingSelectorRequest = undefined;
        const selector = new ModelSelectorComponent(
          data as ModelInfo[],
          (model) => {
            this.occupyInputSlot({ kind: "editor" });
            this.sendSetModel(model.value);
          },
          () => this.occupyInputSlot({ kind: "editor" }),
        );
        this.occupyInputSlot({ kind: "modelSelector", selector });
      },
      (error: unknown) => {
        if (this.pendingSelectorRequest === token) {
          this.pendingSelectorRequest = undefined;
        }
        this.transcript.addBanner({
          text: `supported-models failed: ${String(error)}`,
          color: "error",
        });
        this.ui.requestRender();
      },
    );
  }

  /** Swap the slot's component for the occupant's, focus it, render. */
  private occupyInputSlot(occupant: InputSlotOccupant): void {
    this.inputSlot.removeChild(
      occupantComponent(this.inputSlotOccupant, this.editor),
    );
    const component = occupantComponent(occupant, this.editor);
    this.inputSlot.addChild(component);
    this.inputSlotOccupant = occupant;
    this.ui.setFocus(component);
    this.ui.requestRender();
  }

  /** Make the slot show the head pending ask's prompt; with no ask
   *  pending, an ask prompt gives the slot back to the editor (a selector
   *  stays). Call on every state change. */
  private syncAskPrompt(state: AgentState): void {
    const asks = allPendingAsks(state);
    const head = asks[0];
    const occupant = this.inputSlotOccupant;
    const isAskPrompt =
      occupant.kind === "permissionPrompt" ||
      occupant.kind === "questionPrompt";
    if (head === undefined) {
      this.planEdits.clear();
      if (isAskPrompt) this.occupyInputSlot({ kind: "editor" });
      return;
    }
    if (isAskPrompt && occupant.toolUseId === head.request.toolUseId) {
      occupant.prompt.pendingCount = asks.length;
      return;
    }
    this.showAskPrompt(asks);
  }

  /** Mount the head ask's prompt (superseding any selector fetch); also
   *  the remount after a plan edit. */
  private showAskPrompt(asks: readonly PendingAsk[]): void {
    this.pendingSelectorRequest = undefined;
    const head = asks[0]!;
    this.occupyInputSlot(
      askPromptOccupant(
        head,
        asks.length,
        this.agentState.cwd,
        this.planEdits.get(head.request.toolUseId),
        this.askPromptHandlers,
      ),
    );
  }

  /** Send `interrupt`; failures are ignored. */
  private interrupt(): void {
    void this.client.request({ type: "interrupt" }).catch(() => {});
  }

  /** Any failure shows a banner. */
  private sendPermissionResponse(
    toolUseId: string,
    decision: PermissionResult,
    feedback?: string,
  ): void {
    this.acknowledgeNotices();
    void this.client
      .request({
        type: "permission-response",
        toolUseId,
        decision,
        ...(feedback !== undefined && { feedback }),
      })
      .catch((error: unknown) => {
        this.transcript.addBanner({
          text: `permission response failed: ${String(error)}`,
          color: "error",
        });
        this.ui.requestRender();
      });
  }

  /**
   * `/effort` (both forms): fetch supported-models and resolve the current
   * model's levels. Bare form: open the selector. With `level`: validate
   * against the resolved levels and send — the one place a typo can surface
   * (the CLI runtime silently drops unknown levels into the settings
   * cascade). Not named open…Selector because the direct-set path never
   * opens one.
   */
  private handleEffortCommand(level?: string): void {
    // Only the bare form opens a selector, so only it takes a token.
    const token = level === undefined ? {} : undefined;
    if (token !== undefined) this.pendingSelectorRequest = token;
    void this.client.request({ type: "supported-models" }).then(
      (data) => {
        if (token !== undefined) {
          if (this.pendingSelectorRequest !== token) return;
          this.pendingSelectorRequest = undefined;
        }
        const effortLevels = effortLevelsOf(
          data as ModelInfo[],
          this.agentState.model,
        );
        if (effortLevels.kind !== "levels") {
          this.transcript.addBanner({
            text:
              effortLevels.kind === "unknownModel"
                ? "cannot determine effort levels for the current model"
                : "current model does not support effort levels",
            color: "warning",
          });
          this.ui.requestRender();
          return;
        }
        const { model, levels } = effortLevels;
        if (level !== undefined) {
          const validated = levels.find((candidate) => candidate === level);
          if (validated === undefined) {
            this.transcript.addBanner({
              text: `invalid effort level ${level}; ${model.displayName} supports: ${levels.join(", ")}`,
              color: "warning",
            });
            this.ui.requestRender();
          } else {
            this.sendSetEffort(validated);
          }
          return;
        }
        const selector = new EffortSelectorComponent(
          levels,
          (picked) => {
            this.occupyInputSlot({ kind: "editor" });
            this.sendSetEffort(picked);
          },
          () => this.occupyInputSlot({ kind: "editor" }),
        );
        this.occupyInputSlot({ kind: "effortSelector", selector });
      },
      (error: unknown) => {
        if (token !== undefined && this.pendingSelectorRequest === token) {
          this.pendingSelectorRequest = undefined;
        }
        this.transcript.addBanner({
          text: `supported-models failed: ${String(error)}`,
          color: "error",
        });
        this.ui.requestRender();
      },
    );
  }

  private sendSetEffort(level: EffortLevel): void {
    // No optimistic footer update: it follows from the controlApplied event.
    void this.client
      .request({
        type: "apply-flag-settings",
        settings: { effortLevel: level },
      })
      .catch((error: unknown) => {
        this.transcript.addBanner({
          text: `apply-flag-settings failed: ${String(error)}`,
          color: "error",
        });
        this.ui.requestRender();
      });
  }

  private openTreeSelector(): void {
    this.pendingSelectorRequest = undefined;
    const fileSessionTree = this.fileSessionTree();
    if (fileSessionTree === undefined) {
      this.transcript.addBanner({
        text: "no session file to navigate yet",
        color: "warning",
      });
      this.ui.requestRender();
      return;
    }
    // The rows come from the file session's display tree, rendered once at
    // open; picks resolve on the context tree (a picked row's parent — e.g.
    // of a post-compaction user row — is a relinked occurrence the display
    // tree hides). The marker is the session tree's leaf, not leaf(agentState):
    // the state's is the query-side leaf, which names an entry not yet in
    // the tree while the query leads the file.
    const selector = new TreeSelectorComponent(
      fileSessionTree.leaf,
      fileSessionTree.displayTree,
      fileSessionTree.byEntryId,
      fileSessionTree.toolCalls,
      this.settings.tree,
      (pick) => this.confirmTreePick(fileSessionTree, pick),
      () => this.occupyInputSlot({ kind: "editor" }),
    );
    this.occupyInputSlot({ kind: "treeSelector", selector });
  }

  /** The selector stays dumb; the busy gate and the request live here. The
   *  pick resolves on the session tree the selector showed. */
  private confirmTreePick(
    fileSessionTree: SessionTree,
    pick: TreeNodeRef,
  ): void {
    if (!isIdle(this.agentState)) {
      this.hintText.setText(
        theme.fg("dim", "cannot navigate tree while assistant is busy"),
      );
      this.ui.requestRender();
      return;
    }
    const action = resolveTreePick(
      fileSessionTree.contextTree,
      fileSessionTree.byEntryId,
      pick,
    );
    this.occupyInputSlot({ kind: "editor" });
    this.acknowledgeNotices();
    const request =
      action.rewindTo === null
        ? { type: "set-context" as const, entryIds: [] }
        : { type: "set-context" as const, rewindTo: action.rewindTo };
    // The redraw follows from the contextChanged event; only the pick's
    // editorText is applied here (only the initiating TUI prefills).
    void this.client.request(request).then(
      () => {
        if (action.editorText !== undefined) {
          this.editor.setText(action.editorText);
        }
        this.ui.requestRender();
      },
      (error: unknown) => {
        this.transcript.addBanner({
          text: `set-context failed: ${String(error)}`,
          color: "error",
        });
        this.ui.requestRender();
      },
    );
  }

  /**
   * Registered as a TUI input listener, which pi-tui runs before the focused
   * component sees the key: `{consume: true}` stops dispatch there (keeping
   * these bindings global instead of becoming editor input), undefined lets
   * the key fall through. The return type is structural because pi-tui does
   * not export its InputListenerResult.
   */
  private handleGlobalKey(data: string): { consume: boolean } | undefined {
    if (this.keybindings.matches(data, "app.tools.expand")) {
      this.toolsExpanded = !this.toolsExpanded;
      this.transcript.setToolsExpanded(this.toolsExpanded);
      this.transcript.setCompactSummaryExpanded(this.toolsExpanded);
      this.ui.requestRender();
      return { consume: true };
    }
    if (this.keybindings.matches(data, "app.thinking.toggle")) {
      this.showThinking = !this.showThinking;
      this.transcript.setShowThinking(this.showThinking);
      this.ui.requestRender();
      return { consume: true };
    }
    if (this.keybindings.matches(data, "app.detach")) {
      this.finish({ kind: "detached" });
      return { consume: true };
    }
    // Every other key reaches the input slot's occupant through focus.
    this.hintText.setText("");
    return undefined;
  }

  private cyclePermissionMode(): void {
    // No optimistic footer update: it follows from the controlApplied event.
    void this.client
      .request({
        type: "set-permission-mode",
        mode: nextPermissionMode(this.agentState),
      })
      .catch((error: unknown) => {
        this.transcript.addBanner({
          text: `set-permission-mode failed: ${String(error)}`,
          color: "error",
        });
        this.ui.requestRender();
      });
  }

  /** Release everything that would keep the process alive after the TUI
   *  stops: the footer's git watchers, the activity spinner's interval
   *  (running whenever the agent is not idle at detach time) and the
   *  cache-time timer. */
  dispose(): void {
    this.footerData?.dispose();
    this.loader.stop();
    clearTimeout(this.cacheTimeTimer);
  }

  /** Redraws the footer when its cache time next reads differently, with
   *  one timer rescheduled after every state change and every firing.
   *  The awaited condition is the clock: the reading depends on nothing
   *  else. The timer never keeps the process alive. */
  private scheduleCacheTimeRender(): void {
    clearTimeout(this.cacheTimeTimer);
    const cacheExpiryEstimateMs = getCacheExpiryEstimateMs(this.agentState);
    if (cacheExpiryEstimateMs === undefined) return;
    const delayMs = msUntilCacheTimeChanges(cacheExpiryEstimateMs, Date.now());
    if (delayMs === undefined) return;
    this.cacheTimeTimer = setTimeout(() => {
      this.ui.requestRender();
      this.scheduleCacheTimeRender();
    }, delayMs).unref();
  }

  private syncActivity(): void {
    this.footer.setState(this.agentState);
    this.scheduleCacheTimeRender();
    this.transcript.setCwd(this.agentState.cwd);
    if (this.agentState.cwd !== undefined) {
      this.footerData?.setCwd(this.agentState.cwd);
    }
    // A blocked agent shows the dialog, not a spinner (claude shows none).
    if (
      this.agentState.activity === "idle" ||
      allPendingAsks(this.agentState).length > 0
    ) {
      this.loader.stop();
      this.statusContainer.removeChild(this.loader);
    } else if (!this.statusContainer.children.includes(this.loader)) {
      this.loader.setMessage(this.agentState.activity);
      this.loader.start();
      this.statusContainer.addChild(this.loader);
    } else {
      this.loader.setMessage(this.agentState.activity);
    }
  }
}

/** A node an event of this subscription resolved. */
type NewlyResolvedNode = PendingAtSeedResolvedNode | SubscriptionResolvedNode;

/** Whether resolving the node may have moved its session's display
 *  path. True for a `contextChanged`, and for a `pendingAtSeed` node of
 *  which the subscriber holds nothing: no history entry and no event.
 *
 *  Such a node may have been a `contextChanged`. The daemon emits a
 *  `contextChanged` right behind the entry that completes a boundary.
 *  While that entry awaits its query echo, the `contextChanged` pends
 *  behind it, and a subscriber attaching then never receives it. */
function movesDisplayPath(resolvedNode: NewlyResolvedNode): boolean {
  if (resolvedNode.sessionEvent?.kind === "contextChanged") {
    return true;
  }
  switch (resolvedNode.kind) {
    case "pendingAtSeed":
      return (
        resolvedNode.historyEntry === undefined &&
        resolvedNode.queryEvent === undefined &&
        resolvedNode.sessionEvent === undefined
      );
    case "subscription":
      return false;
  }
}
