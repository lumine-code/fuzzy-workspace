const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

describe("Fuzzy Workspace live item actions", () => {
  let main, editor, scratch, host, item;

  beforeEach(async (t) => {
    for (const operation of ["openExternal", "openPath", "showItemInFolder", "openApplication"])
      if (!(typeof lumine.shell[operation]?.mock?.callCount === "function"))
        t.mock.method(lumine.shell, operation, async () => {});
    if (!(typeof lumine.application.openWindow?.mock?.callCount === "function"))
      t.mock.method(lumine.application, "openWindow", async () => {});
    if (!(typeof lumine.clipboard.write?.mock?.callCount === "function"))
      t.mock.method(lumine.clipboard, "write", () => {});
    scratch = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "workspace-live-")));
    const file = path.join(scratch, "original.txt");
    fs.writeFileSync(file, "owned text\n");
    globalThis.attachToDOM(lumine.workspace.getElement());
    main = (await lumine.packages.activatePackage("fuzzy-workspace")).mainModule;
    editor = await lumine.workspace.open(file);
    host = main.ensureSelectList();
    await host.show();
    item = main.selectList.getItems().find((row) => row.paneItem === editor);
    assert.notEqual(item, undefined);
    await main.selectList.selectItem(item);
  });

  afterEach(async () => {
    await lumine.packages.deactivatePackage("fuzzy-workspace");
    for (const open of lumine.workspace.getTextEditors()) open.destroy();
    await lumine.fileWatchClient.settlePendingTeardown();
    const relative = path.relative(fs.realpathSync.native(os.tmpdir()), scratch);
    if (!relative || relative.startsWith("..") || path.isAbsolute(relative))
      throw new Error("Refusing cleanup outside owned picker scratch");
    fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  });

  it("copies the current path after the listed editor is saved under a new name", async () => {
    const renamed = path.join(scratch, "renamed.txt");
    await editor.saveAs(renamed);
    assert.notEqual(item.uri, editor.getURI());
    await main.selectList.runAction("fuzzy-workspace:copy-selected-path");
    assert.deepEqual(
      lumine.clipboard.write.mock.calls.map((call) => call.arguments),
      [[editor.getURI()]],
    );
    assert.deepEqual(main.workspaceState.get("recentlyUsed", []), [editor.getURI()]);
    assert.deepEqual(main.selectList.getRecentItemIds(), [editor.getURI()]);
  });

  it("closes the listed item after it moves to another pane", async () => {
    const originalPane = lumine.workspace.paneForItem(editor);
    const movedPane = originalPane.splitRight();
    originalPane.moveItemToPane(editor, movedPane, 0);
    assert.equal(lumine.workspace.paneForItem(editor), movedPane);
    assert.equal(item.pane, originalPane);
    await main.selectList.runAction("fuzzy-workspace:close-selected-item");
    assert.equal(editor.isDestroyed(), true);
    assert.ok(!movedPane.getItems().includes(editor));
  });

  it("copies an unchanged item's ordinary path", async () => {
    await main.selectList.runAction("fuzzy-workspace:copy-selected-path");
    assert.deepEqual(
      lumine.clipboard.write.mock.calls.map((call) => call.arguments),
      [[editor.getURI()]],
    );
  });

  it("does not offer the old saved file when the listed editor loses its path", () => {
    assert.equal(main.fileTarget(item, lumine.workspace.getMainWindow())?.path, editor.getPath());
    editor.getBuffer().setPath(null);
    assert.notEqual(item.uri, undefined);
    assert.equal(
      main.fileTarget(item, lumine.workspace.getMainWindow(), { checkFile: true }),
      null,
    );
  });

  it("does not copy a path from a row whose pane item closed", async () => {
    await lumine.workspace.paneForItem(editor).destroyItem(editor);

    assert.equal(await main.performAction("copy-path", { item }), false);
    assert.equal(lumine.clipboard.write.mock.callCount(), 0);
  });

  it("reuses unchanged snapshots and only replaces rows whose active state changed", (t) => {
    const pane = lumine.workspace.paneForItem(editor);
    const second = lumine.workspace.buildTextEditor();
    const third = lumine.workspace.buildTextEditor();
    pane.addItem(second);
    pane.addItem(third);
    pane.activateItem(editor);
    const previous = main.listSnapshot().items;
    const active = t.mock.method(pane, "getActiveItem");

    assert.equal(main.listSnapshot().items, previous);
    assert.equal(active.mock.callCount(), 1);
    pane.activateItem(second);
    const current = main.listSnapshot().items;
    const rowFor = (rows, target) => rows.find(({ paneItem }) => paneItem === target);

    assert.notEqual(current, previous);
    assert.notEqual(rowFor(current, editor), rowFor(previous, editor));
    assert.notEqual(rowFor(current, second), rowFor(previous, second));
    assert.equal(rowFor(current, third), rowFor(previous, third));
    assert.deepEqual(
      [editor, second, third].map((target) => rowFor(current, target).active),
      [false, true, false],
    );
  });

  it("refreshes active rows after repeated focus without losing query, selection or recents", async () => {
    host.hide();
    const otherFile = path.join(scratch, "other.txt");
    fs.writeFileSync(otherFile, "other text\n");
    const other = await lumine.workspace.open(otherFile);
    await host.show();
    const list = host.getModel();
    await list.setQuery(".txt");
    await list.runAction("select-list:toggle-keep-open");
    const recents = [];

    for (const target of [editor, other]) {
      await list.selectItem(list.getItems().find((row) => row.paneItem === target));
      await list.confirmSelection();
      recents.unshift(target.getURI());

      assert.equal(host.isVisible(), true);
      assert.equal(list.getQuery(), ".txt");
      assert.equal(list.getSelectedItem().paneItem, target);
      assert.deepEqual(list.getRecentItemIds().slice(0, recents.length), recents);
      const rows = list.getElement().querySelectorAll('[role="option"]');
      for (const [index, entry] of list.getDisplayedItems().entries()) {
        assert.equal(
          rows[index].classList.contains("active-item"),
          entry.pane.getActiveItem() === entry.paneItem,
        );
      }
    }
  });

  it("does not focus the old item or refresh a newer picker after an accepted open finishes", async (t) => {
    const list = host.getModel();
    await list.runAction("select-list:toggle-keep-open");
    let release, entered;
    const gate = new Promise((resolve) => (release = resolve));
    const started = new Promise((resolve) => (entered = resolve));
    const open = lumine.workspace.open.bind(lumine.workspace);
    t.mock.method(lumine.workspace, "open", async (...args) => {
      const opened = await open(...args);
      if (args[0] === editor) {
        entered();
        await gate;
      }
      return opened;
    });
    const focusing = list.runAction("fuzzy-workspace:focus-selected-item");
    await started;
    host.hide();
    await host.show();
    await list.setQuery("new session query");
    const reload = t.mock.method(list, "reload");
    const element = editor.getElement();
    const targetWindow = lumine.workspace.getWindowForElement(element);
    const show = t.mock.method(targetWindow, "show", async () => {});
    const focusWindow = t.mock.method(targetWindow, "focus", async () => {});
    const focusItem = t.mock.method(element, "focus", () => {});

    release();
    await focusing;

    assert.equal(reload.mock.callCount(), 0);
    assert.equal(show.mock.callCount(), 0);
    assert.equal(focusWindow.mock.callCount(), 0);
    assert.equal(focusItem.mock.callCount(), 0);
    assert.equal(host.isVisible(), true);
    assert.equal(list.getQuery(), "new session query");
  });

  for (const phase of ["show", "focus"]) {
    it(`stops the remaining focus effects when the caller aborts during native ${phase}`, async (t) => {
      const controller = new AbortController();
      const entered = Promise.withResolvers();
      const release = Promise.withResolvers();
      const workspace = lumine.workspace;
      const openResult = editor;
      const open = t.mock.method(workspace, "open", async () => openResult);
      const element = editor.getElement();
      const targetWindow = workspace.getWindowForElement(element);
      const show = t.mock.method(targetWindow, "show", async () => {});
      const focus = t.mock.method(targetWindow, "focus", async () => {});
      const focusItem = t.mock.method(element, "focus", () => {});
      (phase === "show" ? show : focus).mock.mockImplementation(() => {
        entered.resolve();
        return release.promise;
      });

      const pending = main.performAction("focus", {
        item,
        window: workspace.getMainWindow(),
        signal: controller.signal,
      });
      await entered.promise;
      controller.abort();
      release.resolve();
      await pending;

      assert.deepEqual(
        open.mock.calls.map((call) => call.arguments),
        [
          [
            editor,
            {
              searchAllPanes: true,
              signal: controller.signal,
            },
          ],
        ],
      );
      assert.equal(show.mock.callCount(), 1);
      assert.equal(focus.mock.callCount(), phase === "show" ? 0 : 1);
      assert.equal(focusItem.mock.callCount(), 0);
    });
  }
});
