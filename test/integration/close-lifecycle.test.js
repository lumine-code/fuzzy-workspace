const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
describe("fuzzy-workspace close lifecycle", () => {
  let main, editor, pane, item;

  beforeEach(async () => {
    globalThis.attachToDOM(lumine.views.getView(lumine.workspace));
    ({ mainModule: main } = await lumine.packages.activatePackage("fuzzy-workspace"));
    editor = await lumine.workspace.open();
    pane = lumine.workspace.paneForItem(editor);
    main.ensureSelectList();
    await main.selectListHost.show();
    item = main.buildItems().find((entry) => entry.paneItem === editor);
  });

  afterEach(async () => {
    await lumine.packages.deactivatePackage("fuzzy-workspace");
  });

  const delayClose = (t) => {
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    const destroyItem = pane.destroyItem.bind(pane);
    t.mock.method(pane, "destroyItem", async (target) => {
      await gate;
      return destroyItem(target);
    });
    const closing = main.performAction("close", { item }).then(
      () => null,
      (error) => error,
    );
    return { release, closing };
  };

  it("closes the editor and refreshes the current list", async (t) => {
    const snapshot = t.mock.method(main, "listSnapshot");
    await main.performAction("close", { item });
    assert.equal(editor.isDestroyed(), true);
    assert.equal(snapshot.mock.callCount(), 1);
    assert.equal(
      main.selectList.getItems().some((entry) => entry.paneItem === editor),
      false,
    );
  });

  it("releases closed items from hidden lists without building another snapshot", async (t) => {
    const snapshot = t.mock.method(main, "listSnapshot");
    const host = main.selectListHost;
    host.hide();
    await pane.destroyItem(editor);
    await lumine.views.getNextUpdatePromise();
    assert.equal(snapshot.mock.callCount(), 0);
    assert.equal(
      main.items.some((entry) => entry.paneItem === editor),
      false,
    );
    assert.equal(
      main.selectList.getItems().some((entry) => entry.paneItem === editor),
      false,
    );
    await host.show();
    assert.equal(main.selectList.getItemCount(), 0);
  });

  it("disposes the outgoing row's live icon binding when a query replaces it", async (t) => {
    await main.selectList.setItems([]);
    const bind = t.mock.method(lumine.icons, "applyTo");
    await main.selectList.setItems([item]);
    const binding = bind.mock.calls.find((call) =>
      main.selectList.getElement().contains(call.arguments[0]),
    );
    assert.ok(binding);
    const release = t.mock.method(binding.result, "dispose");
    await main.selectList.setQuery("does-not-exist");
    assert.equal(release.mock.callCount(), 1);
  });

  it("follows external additions and closes without losing the filtered position", async () => {
    const list = main.selectList;
    const second = lumine.workspace.buildTextEditor();
    const third = lumine.workspace.buildTextEditor();
    pane.addItem(second);
    pane.addItem(third);
    await lumine.views.getNextUpdatePromise();
    await list.setQuery("untitled");
    await list.selectItem(list.getItems().find((row) => row.paneItem === second));
    await pane.destroyItem(second);
    await globalThis.conditionPromise(() => !list.isFiltering());
    assert.equal(list.getQuery(), "untitled");
    assert.equal(list.getSelectedItem().paneItem, third);
    assert.deepEqual(
      list.getItems().map((row) => row.paneItem),
      [editor, third],
    );
    assert.ok(main.selectListHost.isVisible());
  });

  it("reflects a delayed close in the reopened list without resetting its query", async (t) => {
    const { release, closing } = delayClose(t);
    main.selectListHost.hide();
    const next = lumine.workspace.buildTextEditor();
    pane.addItem(next);
    await main.selectListHost.show();
    await main.selectList.setQuery("untitled");
    const reload = t.mock.method(main.selectList, "reload");
    release();
    assert.equal(await closing, null);
    await globalThis.conditionPromise(() => !main.selectList.isFiltering());
    assert.equal(main.selectList.getItemCount(), 1);
    assert.equal(main.selectList.getQuery(), "untitled");
    assert.equal(main.selectList.getSelectedItem().paneItem, next);
    assert.equal(reload.mock.callCount(), 0);
  });

  it("ignores queued updates after hiding and takes a fresh snapshot on reopen", async (t) => {
    const snapshot = t.mock.method(main, "listSnapshot");
    pane.addItem(lumine.workspace.buildTextEditor());
    main.selectListHost.hide();
    await Promise.resolve();
    assert.equal(snapshot.mock.callCount(), 0);
    await main.selectListHost.show();
    assert.equal(snapshot.mock.callCount(), 1);
    assert.equal(main.selectList.getItemCount(), 2);
  });

  it("removes items closed while suspended when the picker resumes", async (t) => {
    const snapshot = t.mock.method(main, "listSnapshot");
    const step = lumine.workspace.addInputDialog({});
    try {
      await step.show({ crumb: "Actions" });
      await pane.destroyItem(editor);
      assert.equal(snapshot.mock.callCount(), 0);
      assert.ok(lumine.workspace.popModal());
      await Promise.resolve();
      assert.equal(snapshot.mock.callCount(), 1);
      assert.equal(main.selectList.getItemCount(), 0);
    } finally {
      await step.destroy();
    }
  });

  it("finishes an authorized close without reloading a deactivated list", async (t) => {
    const reload = t.mock.method(main.selectList, "reload");
    const { release, closing } = delayClose(t);
    await lumine.packages.deactivatePackage("fuzzy-workspace");
    release();
    assert.equal(await closing, null);
    assert.equal(editor.isDestroyed(), true);
    assert.equal(reload.mock.callCount(), 0);
  });

  it("does not reload a replacement package generation after an old close", async (t) => {
    const { release, closing } = delayClose(t);
    await lumine.packages.deactivatePackage("fuzzy-workspace");
    ({ mainModule: main } = await lumine.packages.activatePackage("fuzzy-workspace"));
    main.ensureSelectList();
    await main.selectListHost.show();
    const reload = t.mock.method(main.selectList, "reload");
    release();
    assert.equal(await closing, null);
    assert.equal(editor.isDestroyed(), true);
    assert.equal(reload.mock.callCount(), 0);
  });
});
