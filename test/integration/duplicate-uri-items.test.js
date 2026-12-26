const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

describe("Fuzzy Workspace views of the same file", () => {
  let main, scratch;

  beforeEach(async (t) => {
    for (const method of ["openExternal", "openPath", "showItemInFolder", "openApplication"]) {
      t.mock.method(lumine.shell, method, async () => {});
    }
    t.mock.method(lumine.application, "openWindow", async () => {});
    t.mock.method(lumine.clipboard, "write", () => {});
    scratch = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "workspace-views-")));
    globalThis.attachToDOM(lumine.workspace.getElement());
    main = (await lumine.packages.activatePackage("fuzzy-workspace")).mainModule;
  });

  afterEach(async () => {
    await lumine.packages.deactivatePackage("fuzzy-workspace");
    for (const editor of lumine.workspace.getTextEditors()) editor.destroy();
    await lumine.fileWatchClient.settlePendingTeardown();
    const base = fs.realpathSync.native(os.tmpdir());
    const relative = path.relative(base, fs.realpathSync.native(scratch));
    if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) {
      throw new Error("Owned scratch escaped the temporary root");
    }
    // Windows can briefly retain delete-pending entries after watcher teardown.
    await fs.promises.rm(scratch, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 100,
    });
  });

  async function openFile(name = "shared.txt") {
    const file = path.join(scratch, name);
    fs.writeFileSync(file, "sample\n");
    return lumine.workspace.open(file);
  }

  it("lists and focuses both editor instances in split panes", async () => {
    const first = await openFile();
    const firstPane = lumine.workspace.paneForItem(first);
    const secondPane = (
      await lumine.workspace.copyPaneItem(firstPane.getActiveItem(), {
        sourcePane: firstPane,
        splitDirection: "right",
      })
    ).pane;
    const second = secondPane.getActiveItem();
    assert.notEqual(second, first);
    assert.equal(second.getURI(), first.getURI());
    const host = main.ensureSelectList();
    await host.show();
    const items = main.selectList.getItems();
    assert.equal(items.length, 2);
    assert.equal(new Set(items.map((item) => main.selectList.getItemId(item))).size, 2);
    const selected = items.find((item) => item.paneItem === second);
    assert.notEqual(selected, undefined);
    if (!selected) return;
    await main.selectList.selectItem(selected);
    await main.selectList.runAction("fuzzy-workspace:focus-selected-item");
    assert.equal(lumine.workspace.getActivePane(), secondPane);
    assert.equal(lumine.workspace.getActiveTextEditor(), second);
  });

  it("retains a normal file's URI as its persisted recent entry", async () => {
    const editor = await openFile("ordinary.txt");
    await main.ensureSelectList().show();
    const item = main.selectList.getItems()[0];
    await main.selectList.recordRecentItem(item);
    assert.deepEqual(main.workspaceState.get("recentlyUsed", []), [editor.getURI()]);
  });

  it("releases old URI owners as two open views move and close", async () => {
    const pane = lumine.workspace.getActivePane();
    let uri = "test://0";
    const views = Array.from({ length: 2 }, () => {
      const item = document.createElement("div");
      item.getURI = item.getTitle = () => uri;
      pane.addItem(item);
      return item;
    });
    await main.ensureSelectList().show();
    for (let i = 1; i <= 20; i++) {
      uri = "test://" + i;
      for (const view of views) lumine.workspace.didChangePaneItemURI(view, pane);
      await Promise.resolve();
      const rows = main.selectList.getItems();
      assert.deepEqual(
        rows.map((row) => row.title),
        [uri, uri],
      );
      assert.notEqual(main.getItemId(rows[0]), main.getItemId(rows[1]));
      assert.deepEqual([...main.uriOwners.keys()], [uri]);
    }
    main.selectListHost.hide();
    for (const view of views) await pane.destroyItem(view, true);
    assert.equal(main.uriOwners.size, 0);
  });

  it("persists the file URI and keeps the other view reachable after closing one view", async () => {
    const first = await openFile();
    const second = (
      await lumine.workspace.copyPaneItem(lumine.workspace.paneForItem(first).getActiveItem(), {
        sourcePane: lumine.workspace.paneForItem(first),
        splitDirection: "right",
      })
    ).pane.getActiveItem();
    await main.ensureSelectList().show();
    const item = main.selectList.getItems().find((entry) => entry.paneItem === second);
    assert.notEqual(item, undefined);
    if (!item) return;
    const id = main.selectList.getItemId(item);
    await main.selectList.recordRecentItem(item);
    assert.deepEqual(main.workspaceState.get("recentlyUsed", []), [first.getURI()]);
    await main.performAction("close", {
      item: main.selectList.getItems().find((entry) => entry.paneItem === first),
    });
    const remaining = main.selectList.getItems();
    assert.equal(remaining.length, 1);
    assert.equal(remaining[0].paneItem, second);
    assert.equal(main.selectList.getItemId(remaining[0]), id);
    assert.deepEqual(main.workspaceState.get("recentlyUsed", []), [second.getURI()]);
    await main.selectList.selectItem(remaining[0]);
    await main.selectList.runAction("fuzzy-workspace:focus-selected-item");
    assert.equal(lumine.workspace.getActiveTextEditor(), second);
  });

  it("keeps the selected duplicate view recent after its file URI is committed", async () => {
    const first = await openFile();
    const second = (
      await lumine.workspace.copyPaneItem(first, {
        sourcePane: lumine.workspace.paneForItem(first),
        splitDirection: "right",
      })
    ).pane.getActiveItem();
    await main.ensureSelectList().show();
    const item = main.selectList.getItems().find((entry) => entry.paneItem === second);
    const id = main.selectList.getItemId(item);

    await main.selectList.recordRecentItem(item);

    assert.deepEqual(main.workspaceState.get("recentlyUsed", []), [first.getURI()]);
    assert.deepEqual(main.selectList.getRecentItemIds(), [id]);
    assert.equal(main.selectList.isRecentItem(item), true);
    assert.equal(
      main.selectList.isRecentItem(
        main.selectList.getItems().find((entry) => entry.paneItem === first),
      ),
      false,
    );
  });

  it("keeps distinct untitled editors reachable", async () => {
    const first = await lumine.workspace.open();
    const pane = lumine.workspace.paneForItem(first);
    const second = lumine.workspace.buildTextEditor();
    pane.addItem(second);
    await main.ensureSelectList().show();
    const items = main.selectList.getItems();
    assert.equal(items.length, 2);
    assert.equal(new Set(items.map((item) => main.selectList.getItemId(item))).size, 2);
    assert.deepEqual(main.workspaceState.get("recentlyUsed", []), []);
  });
});
