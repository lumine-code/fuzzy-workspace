const {
  CompositeDisposable,
  Disposable,
  Emitter,
  ServiceSelection,
  updateRecentItemIds,
} = require("lumine");
const fs = require("fs");
const path = require("path");
const { fileURLToPath } = require("url");

const CONTAINERS = [
  { label: "Center", get: () => lumine.workspace.getCenter() },
  { label: "Left Dock", get: () => lumine.workspace.getLeftDock() },
  { label: "Right Dock", get: () => lumine.workspace.getRightDock() },
  { label: "Bottom Dock", get: () => lumine.workspace.getBottomDock() },
];

module.exports = {
  provideBackgroundTips() {
    return {
      packageName: "fuzzy-workspace",
      tips: [
        "You can jump to anything already open in the workspace with {{ 'fuzzy-workspace:toggle' | keystroke }}",
      ],
    };
  },

  items: [],
  selectList: null,
  selectListHost: null,
  disposables: null,
  recentlyUsed: [],
  recentCount: 0,
  untitledItemIds: null,
  nextUntitledItemId: 0,
  paneItemIds: null,
  uriOwners: null,
  duplicateItemOwners: null,

  ensureSelectList(window = lumine.workspace.getMainWindow()) {
    const existing = this.windowLists.get(window);
    if (existing) return existing.host;

    const selectListOptions = {
      emptyMessage: "No open items found",
      getItemId: (item) => this.getItemId(item),
      search: {
        getFilterText: (item) => item.title,
        ignoreDiacritics: true,
        algorithm: "command-t",
      },
      renderItem: (item, options) => this.renderItem(item, options),
      source: {
        mode: "snapshot",
        load: () => this.listSnapshot(),
      },
      commands: {
        "fuzzy-workspace:focus-selected-item": {
          description: "Reveal the item's dock if hidden, activate its pane, and focus it.",
          didDispatch: (event) => this.performAction("focus", event.detail, window),
        },
        "fuzzy-workspace:open-selected-with": {
          description: "Choose an opener for the selected saved file.",
          didDispatch: ({ detail }) =>
            this.performFileAction(detail.item, "with", detail.signal, window),
        },
        "fuzzy-workspace:open-selected-external": {
          description: "Open the selected saved file in its external application.",
          didDispatch: ({ detail }) =>
            this.performFileAction(detail.item, "external", detail.signal, window),
        },
        "fuzzy-workspace:show-selected-in-folder": {
          description: "Reveal the selected saved file in the system file manager.",
          didDispatch: ({ detail }) =>
            this.performFileAction(detail.item, "show", detail.signal, window),
        },
        "fuzzy-workspace:close-selected-item": {
          description: "Close the item in its pane, keeping the list open.",
          didDispatch: (event) => this.performAction("close", event.detail, window),
        },
        "fuzzy-workspace:copy-selected-path": {
          description: "Copy the item's file path or URI to the clipboard.",
          didDispatch: (event) => this.performAction("copy-path", event.detail, window),
        },
        "fuzzy-workspace:query-selection": {
          description: "Use the editor selection as the query.",
          didDispatch: () => this.ensureSelectList(window).getModel().setQueryFromSelection(),
        },
      },
      actions: [
        {
          command: "fuzzy-workspace:focus-selected-item",
          context: "item",
          primary: true,
          group: "Navigate",
          disposition: "close",
          recordsRecent: ({ item }) => Boolean(item.uri),
        },
        ...[
          "fuzzy-workspace:open-selected-with",
          "fuzzy-workspace:open-selected-external",
          "fuzzy-workspace:show-selected-in-folder",
        ].map((command) => ({
          command,
          context: "item",
          group: "File",
          disposition: "close",
          when: ({ item }) => Boolean(this.fileTarget(item, window)),
        })),
        {
          command: "fuzzy-workspace:close-selected-item",
          context: "item",
          group: "Manage",
          disposition: "stay",
          recordsRecent: ({ item }) => Boolean(item.uri),
        },
        {
          command: "fuzzy-workspace:copy-selected-path",
          context: "item",
          group: "Path",
          disposition: "close",
          enabled: ({ item }) => Boolean(this.uriFor(item.paneItem)),
          disabledReason: "The selected item has no path or URI.",
          recordsRecent: ({ item }) => Boolean(item.uri),
        },
        {
          command: "fuzzy-workspace:query-selection",
          context: "dialog",
          group: "Query",
          disposition: "stay",
        },
      ],
      recents: {
        limit: this.recentCount,
        adapter: {
          serializesWrites: true,
          load: () => this.runtimeRecentIds(this.recentlyUsed),
          save: (ids, change) => {
            const persistedId = (id) => {
              if (typeof id === "string") {
                const owner = this.uriOwners.get(id)?.deref();
                return (owner && this.uriFor(owner)) || id;
              }
              const record = this.duplicateItemOwners.get(id);
              const owner = record?.owner.deref();
              return (owner && this.uriFor(owner)) || record?.uri;
            };
            const persisted = normalizeRecentIds(ids.map(persistedId));
            let intent = change;
            if (change?.type === "record" || change?.type === "remove") {
              const id = persistedId(change.id);
              if (change.type === "record" && typeof id === "string") {
                const owner =
                  typeof change.id === "string"
                    ? this.uriOwners.get(change.id)
                    : this.duplicateItemOwners.get(change.id)?.owner;
                if (owner) this.recentViews.set(id, owner);
              } else if (change.type === "remove") this.recentViews.delete(id);
              intent =
                typeof id === "string" ? { ...change, id } : { type: "limit", limit: change.limit };
            } else if (change?.type === "clear") this.recentViews.clear();
            return this.workspaceState
              .mutate("recentlyUsed", (current) =>
                updateRecentItemIds(normalizeRecentIds(current), persisted, intent),
              )
              .then((committed) => this.runtimeRecentIds(committed));
          },
          onDidChange: (callback) =>
            this.recentEvents.on("did-change", (ids) => callback(this.runtimeRecentIds(ids))),
        },
      },
    };

    const host = lumine.workspace.addSelectList(selectListOptions, {
      window,
      className: "fuzzy-workspace",
      crumb: "Workspace",
    });
    const model = host.getModel();
    const lease = new CompositeDisposable();
    const record = { host, model, lease, pending: null };
    lease.add(
      window.onWillDestroy(() => {
        this.windowLists.delete(window);
        lease.dispose();
        void host.destroy();
      }),
      host.onDidOpen(() => {
        record.pane = window.getEditorContainer().getActivePane();
        record.dirty = false;
      }),
      host.onDidResume(() => {
        if (record.dirty) this.scheduleRefresh(record);
      }),
      host.onDidHide(() => {
        record.pending = null;
        record.pane = null;
        if (record.dirty) this.releaseHiddenRows(record);
      }),
    );
    this.windowLists.set(window, record);
    if (window.isMain()) {
      this.selectListHost = host;
      this.selectList = model;
    }
    return host;
  },

  activate(context) {
    this.workspaceState = context.workspaceState;
    this.windowLists = new Map();
    this.launcherSelection = new ServiceSelection();
    this.openExternalSelection = new ServiceSelection();
    this.recentEvents = new Emitter();
    this.items = Object.freeze([]);
    this.itemRows = new WeakMap();
    this.untitledItemIds = new WeakMap();
    this.nextUntitledItemId = 0;
    this.paneItemIds = new WeakMap();
    this.uriOwners = new Map();
    // A duplicate's non-registered symbol may still be needed to persist an
    // action after its pane closes. Keep the mapping only while the ID is live.
    this.duplicateItemOwners = new WeakMap();
    this.recentViews = new Map();
    this.recentCount = lumine.config.get("fuzzy-workspace.recentCount");
    this.recentlyUsed = normalizeRecentIds(this.workspaceState.get("recentlyUsed", [])).slice(
      0,
      this.recentCount,
    );

    this.disposables = new CompositeDisposable(
      this.workspaceState.observe("recentlyUsed", (ids, { scopeChanged }) => {
        if (scopeChanged) this.recentViews.clear();
        this.recentlyUsed = normalizeRecentIds(ids).slice(0, this.recentCount);
        const retained = new Set(this.recentlyUsed);
        for (const uri of this.recentViews.keys())
          if (!retained.has(uri)) this.recentViews.delete(uri);
        this.recentEvents.emit("did-change", this.recentlyUsed);
      }),
      lumine.workspace.onDidAddPaneItem(() => this.scheduleRefresh()),
      lumine.workspace.onDidChangePaneItemURI(({ item }) => {
        this.releaseOwner(item);
        this.scheduleRefresh();
      }),
      lumine.workspace.onDidDestroyPaneItem(({ item }) => {
        this.releaseOwner(item);
        // A frozen row also owns a real pane item. Do not retain every
        // closed editor until the user next opens the workspace finder.
        this.items = Object.freeze([]);
        for (const record of this.windowLists.values()) this.releaseHiddenRows(record);
        this.scheduleRefresh();
      }),
      lumine.config.onDidChange("fuzzy-workspace.recentCount", ({ newValue }) => {
        this.recentCount = newValue;
        for (const record of this.windowLists.values())
          void record.model.setRecentLimit(newValue).catch(reportStorageError);
      }),
      lumine.commands.add("lumine-workspace", {
        "fuzzy-workspace:toggle": (event) => this.ensureSelectList(event.context?.window).toggle(),
        "fuzzy-workspace:clear-recent": {
          description: "Forget the recently used items kept at the top of the list.",
          didDispatch: () => this.ensureSelectList().getModel().clearRecentItems(),
        },
      }),
    );
  },

  async deactivate() {
    this.disposables?.dispose();
    this.launcherSelection?.dispose();
    this.openExternalSelection?.dispose();
    const records = [...(this.windowLists?.values() ?? [])];
    this.windowLists?.clear();
    for (const record of records) record.lease.dispose();
    this.recentEvents?.dispose();
    await Promise.all(records.map((record) => record.host.destroy()));
    this.disposables = null;
    this.selectListHost = null;
    this.selectList = null;
    this.items = [];
    this.itemRows = null;
    this.paneItemIds = null;
    this.uriOwners = null;
    this.duplicateItemOwners = null;
    this.recentViews = null;
  },

  scheduleRefresh(record) {
    if (!record) {
      for (const list of this.windowLists.values()) this.scheduleRefresh(list);
      return;
    }
    record.dirty = true;
    if (!record.host.isVisible() || record.pending) return;
    const pending = Promise.resolve().then(() => {
      if (record.pending !== pending || record.lease.disposed) return;
      record.pending = null;
      if (!record.host.isVisible()) return;
      record.dirty = false;
      if (record.model.isLoading()) return record.model.reload();
      return record.model.update({
        ...this.listSnapshot(),
        itemUpdateOptions: { selection: { mode: "preserve-position" }, preserveViewport: true },
      });
    });
    record.pending = pending;
    void pending.catch((error) => {
      if (!record.lease.disposed && record.host.isVisible())
        record.model.setStatus({ type: "error", message: error.message });
    });
  },

  releaseHiddenRows(record) {
    // A breadcrumb temporarily suspends the list while keeping its session.
    if (record.pane || record.host.isVisible() || !record.model.getItemCount()) return;
    void record.model.update({ items: [], infoMessage: null });
  },

  releaseOwner(item) {
    this.itemRows.delete(item);
    const previous = this.paneItemIds.get(item);
    if (!previous) return;
    if (this.uriOwners.get(previous.uri)?.deref() === item) this.uriOwners.delete(previous.uri);
    if (this.recentViews.get(previous.uri)?.deref() === item) this.recentViews.delete(previous.uri);
    this.paneItemIds.delete(item);
  },

  runtimeRecentIds(ids) {
    return ids.map((uri) => {
      const owner = this.recentViews.get(uri)?.deref();
      const cached = owner && this.paneItemIds.get(owner);
      if (cached?.uri === uri && lumine.workspace.paneForItem(owner) && this.uriFor(owner) === uri)
        return cached.id;
      this.recentViews.delete(uri);
      return uri;
    });
  },

  getItemId(item) {
    // Recording a recent after close can ask for the old row's ID again.
    // Resolve it from that row without registering a closed owner.
    if (item.id != null) return item.id;
    const cached = this.paneItemIds.get(item.paneItem);
    if (cached && cached.uri !== item.uri) this.releaseOwner(item.paneItem);
    if (item.uri) {
      if (cached?.uri === item.uri) return cached.id;
      const owner = this.uriOwners.get(item.uri)?.deref();
      let id = item.uri;
      if (
        owner &&
        owner !== item.paneItem &&
        lumine.workspace.paneForItem(owner) &&
        this.uriFor(owner) === item.uri
      ) {
        id = Symbol("fuzzy-workspace-duplicate-view");
        this.duplicateItemOwners.set(id, { uri: item.uri, owner: new WeakRef(item.paneItem) });
      } else {
        this.uriOwners.set(item.uri, new WeakRef(item.paneItem));
      }
      this.paneItemIds.set(item.paneItem, { uri: item.uri, id });
      return id;
    }
    let id = this.untitledItemIds.get(item.paneItem);
    if (!id) {
      id = Symbol(`fuzzy-workspace-untitled-${++this.nextUntitledItemId}`);
      this.untitledItemIds.set(item.paneItem, id);
    }
    return id;
  },

  buildItems() {
    const items = [];
    for (const { label, get } of CONTAINERS) {
      const container = get();
      if (!container) continue;
      for (const pane of container.getPanes()) {
        const activeItem = pane.getActiveItem();
        for (const paneItem of pane.getItems()) {
          const previous = this.itemRows.get(paneItem);
          const uri = this.uriFor(paneItem);
          const title = this.titleFor(paneItem);
          const active = paneItem === activeItem;
          if (
            previous?.pane === pane &&
            previous.container === label &&
            previous.active === active &&
            previous.title === title &&
            previous.uri === uri
          ) {
            items.push(previous);
          } else {
            const row = { paneItem, pane, container: label, active, title, uri };
            row.id = this.getItemId(row);
            Object.freeze(row);
            this.itemRows.set(paneItem, row);
            items.push(row);
          }
        }
      }
    }
    // An unchanged source retains both the SelectList's records and its search preparation.
    return items.length === this.items.length &&
      items.every((item, index) => item === this.items[index])
      ? this.items
      : Object.freeze(items);
  },

  titleFor(paneItem) {
    if (paneItem && typeof paneItem.getTitle === "function") {
      const title = paneItem.getTitle();
      if (title) return title;
    }
    return "untitled";
  },

  uriFor(paneItem) {
    if (paneItem && typeof paneItem.getURI === "function") {
      return paneItem.getURI() || undefined;
    }
    if (paneItem && typeof paneItem.getPath === "function") {
      return paneItem.getPath() || undefined;
    }
    return undefined;
  },

  renderItem(item, { highlight }) {
    // The item's own icon name wins over its path — `normalizeTarget` settles
    // that. Only a real path is offered as one; a `scheme://` URI is not. An
    // item with neither still reads as a file.
    const uri = item.uri && !item.uri.includes("://") ? item.uri : null;
    let target = { item: item.paneItem, path: uri, context: "fuzzy-workspace" };
    if (lumine.icons.iconFor(target).render === "none") target = { name: "file-text" };

    return {
      className: item.active ? "active-item" : undefined,
      primary: highlight(item.title),
      secondary: item.uri || item.container,
      didRender: (li) => {
        li.firstChild.dataset.container = item.container;
        return lumine.icons.applyTo(li.firstChild, target, { setData: false });
      },
    };
  },

  infoLine() {
    return `${this.items.length} open item${this.items.length !== 1 ? "s" : ""}`;
  },

  listSnapshot() {
    this.items = this.buildItems();
    return {
      items: this.items,
      infoMessage: this.infoLine(),
    };
  },

  async performAction(
    mode,
    context = {},
    sourceWindow = context.window ?? lumine.workspace.getMainWindow(),
  ) {
    if (mode === "focus" && context.signal?.aborted) return;
    const list = this.ensureSelectList(sourceWindow).getModel();
    const item = context.item ?? list.getSelectedItem();
    if (!item) return;

    if (mode === "copy-path") {
      if (!lumine.workspace.paneForItem(item.paneItem)) return false;
      const uri = this.uriFor(item.paneItem);
      if (!uri) {
        lumine.notifications.addWarning("Selected item has no path");
        return false;
      }
      lumine.clipboard.write(uri);
      return;
    }

    if (mode === "close") {
      const pane = lumine.workspace.paneForItem(item.paneItem);
      if (!pane) return false;
      // The pane's destruction event updates every open list, including this
      // one. A delayed close must not force a new session to reload.
      await pane.destroyItem(item.paneItem);
      return;
    }

    if (mode === "focus") {
      const owner = this.disposables;
      const workspace = lumine.workspace;
      const record = this.windowLists.get(sourceWindow);
      const sessionId = context.sessionId ?? list.getActionContext().sessionId;
      const keepOpen = context.keepOpen ?? list.isKeepOpen();
      const { signal } = context;
      const pane = workspace.paneForItem(item.paneItem);
      const current = () =>
        owner &&
        !owner.disposed &&
        this.disposables === owner &&
        !signal?.aborted &&
        !sourceWindow.isDestroyed() &&
        this.windowLists.get(sourceWindow) === record &&
        record?.model === list &&
        list.getActionContext().sessionId === sessionId &&
        pane &&
        !pane.isDestroyed() &&
        workspace.paneForItem(item.paneItem) === pane;
      if (!current()) return;
      const opened = await workspace.open(item.paneItem, {
        searchAllPanes: true,
        signal,
      });
      const itemIsActive = () => current() && pane.isActive() && pane.getActiveItem() === opened;
      if (opened !== item.paneItem || !itemIsActive()) return;
      const element = opened.getElement?.();
      if (typeof element?.focus === "function") {
        const targetWindow = workspace.getWindowForElement(element);
        const targetIsCurrent = () =>
          itemIsActive() &&
          !targetWindow?.isDestroyed() &&
          workspace.getWindowForElement(element) === targetWindow;
        if (!targetIsCurrent()) return;
        await targetWindow?.show();
        if (!targetIsCurrent()) return;
        await targetWindow?.focus();
        if (!targetIsCurrent()) return;
        element.focus();
      }
      if (keepOpen && itemIsActive() && record.host.isVisible()) return list.reload();
    }
  },

  fileTarget(item, window, { checkFile = false } = {}) {
    const paneItem = item?.paneItem;
    if (!paneItem || !lumine.workspace.paneForItem(paneItem)) return null;
    let filePath = paneItem.getPath?.() ?? this.uriFor(paneItem);
    if (typeof filePath !== "string") return null;
    if (/^file:/i.test(filePath)) {
      try {
        filePath = fileURLToPath(filePath);
      } catch {
        return null;
      }
    }
    if (!path.isAbsolute(filePath)) return null;
    if (checkFile) {
      try {
        if (!fs.statSync(filePath).isFile()) return null;
      } catch {
        return null;
      }
    }
    const capturedPane = this.windowLists.get(window)?.pane;
    const pane =
      capturedPane &&
      !capturedPane.isDestroyed() &&
      capturedPane.getContainer()?.getWindow() === window
        ? capturedPane
        : window.getEditorContainer().getActivePane();
    return { path: filePath, pane };
  },

  async performFileAction(item, mode, signal, window) {
    if (!this.disposables || this.disposables.disposed || window.isDestroyed() || signal?.aborted)
      return;
    const target = this.fileTarget(item, window, { checkFile: true });
    if (!target) return;
    if (mode === "with") {
      const launcher = this.launcherSelection?.current;
      if (!launcher) throw new Error("The Launcher package is not available.");
      return launcher.open(target);
    }
    const external = this.openExternalSelection?.current;
    if (!external) throw new Error("The Open External service is not available.");
    return mode === "external"
      ? external.openExternal(target.path)
      : external.showInFolder(target.path);
  },

  consumeLauncher(service, delivery) {
    return this.launcherSelection?.add(service, delivery) ?? new Disposable();
  },

  consumeOpenExternal(service, delivery) {
    return this.openExternalSelection?.add(service, delivery) ?? new Disposable();
  },
};

function normalizeRecentIds(ids) {
  return [...new Set((Array.isArray(ids) ? ids : []).filter((id) => typeof id === "string"))];
}

function reportStorageError(error) {
  lumine.notifications.addError("Unable to save recent items", {
    detail: error.message,
    persistent: true,
  });
}
