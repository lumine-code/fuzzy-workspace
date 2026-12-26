const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const { isDeepStrictEqual } = require("node:util");
const path = require("path");
const os = require("os");

describe("fuzzy-workspace recent items", () => {
  let main, workspaceElement;

  const alpha = path.join(os.tmpdir(), "fuzzy-workspace-alpha.txt");
  const beta = path.join(os.tmpdir(), "fuzzy-workspace-beta.txt");

  beforeEach(async () => {
    workspaceElement = lumine.views.getView(lumine.workspace);
    globalThis.attachToDOM(workspaceElement);
    lumine.config.set("fuzzy-workspace.recentCount", 10);

    await lumine.workspace.open(alpha);
    await lumine.workspace.open(beta);

    const activation = lumine.packages.activatePackage("fuzzy-workspace");
    const opening = lumine.commands.dispatch(workspaceElement, "fuzzy-workspace:toggle");
    main = (await activation).mainModule;
    await opening;
    main.selectListHost.hide();
    await main.selectList.clearRecentItems();
  });

  afterEach(async () => {
    await lumine.packages.deactivatePackage("fuzzy-workspace");
  });

  async function showList() {
    await main.selectListHost.show();
    return main.selectList;
  }

  it("keeps the query and selected row without loading again when recent history changes", async (t) => {
    const list = await showList();
    list.setQuery("txt");
    await lumine.views.getNextUpdatePromise();
    const item = itemFor(beta);
    await list.selectItem(item);
    const reload = t.mock.method(list, "reload");
    const load = t.mock.method(main, "listSnapshot");
    const loading = t.mock.method(list, "setLoadingState");

    await main.workspaceState.update("recentlyUsed", [alpha]);
    await list.recordRecentItem(item);
    await lumine.views.getNextUpdatePromise();

    assert.equal(list.getQuery(), "txt");
    assert.equal(list.getSelectedItem(), item);
    assert.equal(reload.mock.callCount(), 0);
    assert.equal(load.mock.callCount(), 0);
    assert.equal(loading.mock.callCount(), 0);
  });

  function itemFor(uri) {
    return main.items.find((item) => item.uri === uri);
  }

  it("keeps the items it focused at the top, ruled off from the rest", async () => {
    await showList();
    await main.selectList.recordRecentItem(itemFor(alpha));

    const selectList = await showList();

    assert.equal(selectList.getDisplayedItems()[0].uri, alpha);
    const separator = selectList.getElement().querySelector(".select-list-separator");
    assert.ok(separator.previousElementSibling.textContent.includes("alpha"));
    assert.ok(!separator.nextElementSibling.textContent.includes("alpha"));
  });

  it("records an item when it is focused", async (t) => {
    const selectList = await showList();
    await selectList.selectItem(itemFor(alpha));

    const workspace = lumine.workspace;
    const open = t.mock.method(workspace, "open");
    const item = itemFor(alpha);
    const pane = workspace.paneForItem(item.paneItem);
    const { status, signal } = await selectList.runAction("fuzzy-workspace:focus-selected-item");

    assert.equal(status, "success");
    assert.deepEqual(main.recentlyUsed, [alpha]);
    assert.deepEqual(main.workspaceState.get("recentlyUsed", []), [alpha]);
    assert.deepEqual(
      open.mock.calls.map((call) => call.arguments),
      [[item.paneItem, { searchAllPanes: true, signal }]],
    );
    assert.equal(workspace.paneForItem(item.paneItem), pane);
    assert.equal(pane.getActiveItem(), item.paneItem);
  });

  it("records an item for every action over it, not only a focus", async (t) => {
    t.mock.method(lumine.clipboard, "write", () => {});
    const selectList = await showList();
    await selectList.selectItem(itemFor(beta));

    await selectList.runAction("fuzzy-workspace:copy-selected-path");

    assert.ok(
      lumine.clipboard.write.mock.calls.some((call) => isDeepStrictEqual(call.arguments, [beta])),
    );
    assert.deepEqual(main.recentlyUsed, [beta]);
  });

  it("records an item it closed, since reopening brings it back", async () => {
    const selectList = await showList();
    await selectList.selectItem(itemFor(beta));

    await selectList.runAction("fuzzy-workspace:close-selected-item");

    assert.deepEqual(main.recentlyUsed, [beta]);
  });

  it("never records an item that has no URI", async (t) => {
    await showList();
    const untitled = {
      uri: undefined,
      title: "untitled",
      container: "Center",
      paneItem: {},
      pane: {},
    };
    await main.selectList.update({ items: [untitled] });
    t.mock.method(lumine.workspace, "open", async () => null);
    await main.selectList.runAction("fuzzy-workspace:focus-selected-item");

    assert.deepEqual(main.recentlyUsed, []);
  });

  it("drops one item from the section without closing the list", async () => {
    await showList();
    await main.selectList.recordRecentItem(itemFor(beta));
    await main.selectList.recordRecentItem(itemFor(alpha));
    const selectList = await showList();
    await selectList.selectItem(itemFor(alpha));

    await selectList.runAction("select-list:remove-recent");
    await lumine.views.getNextUpdatePromise();

    assert.deepEqual(main.recentlyUsed, [beta]);
    assert.equal(main.selectListHost.isVisible(), true);
    assert.equal(selectList.getSelectedItem().uri, alpha);
  });

  it("offers the action only while a recent item is selected", async () => {
    await showList();
    await main.selectList.recordRecentItem(itemFor(alpha));
    const selectList = await showList();

    await selectList.selectItem(itemFor(alpha));
    let actions = selectList.getAvailableActions().map((action) => action.command);
    assert.ok(actions.includes("select-list:remove-recent"));

    await selectList.selectItem(itemFor(beta));
    actions = selectList.getAvailableActions().map((action) => action.command);
    assert.ok(!actions.includes("select-list:remove-recent"));
    assert.ok(actions.includes("fuzzy-workspace:copy-selected-path"));
  });

  it("stands the section down under a query", async () => {
    await showList();
    await main.selectList.recordRecentItem(itemFor(alpha));
    const selectList = await showList();

    await selectList.setQuery("beta");

    assert.equal(selectList.getElement().querySelector(".select-list-separator"), null);
  });

  it("caps the list at the configured count", async () => {
    await showList();
    lumine.config.set("fuzzy-workspace.recentCount", 1);

    await main.selectList.recordRecentItem(itemFor(alpha));
    await main.selectList.recordRecentItem(itemFor(beta));

    assert.deepEqual(main.recentlyUsed, [beta]);
  });

  it("forgets everything on clear-recent", async () => {
    await showList();
    await main.selectList.recordRecentItem(itemFor(alpha));
    const selectList = await showList();

    await lumine.commands.dispatch(workspaceElement, "fuzzy-workspace:clear-recent");
    await lumine.views.getNextUpdatePromise();

    assert.deepEqual(main.recentlyUsed, []);
    assert.equal(selectList.getElement().querySelector(".select-list-separator"), null);
  });
  it("projects stored history changes into the existing list and persists the next use", async () => {
    await showList();
    const list = main.selectList;
    const restored = beta;
    await main.workspaceState.update("recentlyUsed", [restored]);
    assert.equal(main.selectList, list);
    assert.deepEqual(list.getRecentItemIds(), [restored]);
    await list.recordRecentItem(itemFor(alpha));
    assert.deepEqual(main.workspaceState.get("recentlyUsed", []), [
      list.getItemId(itemFor(alpha)),
      restored,
    ]);
  });
  it("keeps concurrent records from two window lists and honours removal and clear", async () => {
    const extra = await lumine.workspace.openEditorWindow({ show: false });
    try {
      await showList();
      const local = main.selectList;
      const remote = main.ensureSelectList(extra).getModel();
      const first = itemFor(alpha);
      const second = itemFor(beta);
      const ids = [local.getItemId(second), local.getItemId(first)];
      await Promise.all([local.recordRecentItem(first), remote.recordRecentItem(second)]);
      assert.deepEqual(main.workspaceState.get("recentlyUsed"), ids);
      assert.deepEqual(local.getRecentItemIds(), ids);
      assert.deepEqual(remote.getRecentItemIds(), ids);
      await local.removeRecentItem(ids[1]);
      assert.deepEqual(main.workspaceState.get("recentlyUsed"), [ids[0]]);
      await remote.clearRecentItems();
      assert.deepEqual(main.workspaceState.get("recentlyUsed"), []);
    } finally {
      await lumine.workspace.closeEditorWindow(extra);
    }
  });
});
