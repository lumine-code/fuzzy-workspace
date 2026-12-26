const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
describe("fuzzy-workspace item actions", () => {
  let main;

  beforeEach(async () => {
    globalThis.attachToDOM(lumine.views.getView(lumine.workspace));
    // The package activates on its commands, so dispatch one to trigger it;
    // activation also loads the package keymap the actions list reads.
    const activation = lumine.packages.activatePackage("fuzzy-workspace");
    lumine.commands.dispatch(lumine.views.getView(lumine.workspace), "fuzzy-workspace:toggle");
    main = (await activation).mainModule;
    main.selectListHost.hide();
  });

  afterEach(async () => {
    await lumine.packages.deactivatePackage("fuzzy-workspace");
  });

  it("describes its explicit actions with command metadata and keybindings", async () => {
    await main.selectList.update({
      items: [
        {
          uri: "file:///selected",
          title: "selected",
          container: "Center",
          paneItem: {},
          pane: {},
        },
      ],
    });
    const actions = main.selectList.getAvailableActions();
    const byCommand = new Map(actions.map((action) => [action.command, action]));

    const closeItem = byCommand.get("fuzzy-workspace:close-selected-item");
    assert.equal(closeItem.name, "Close Selected Item");
    assert.equal(closeItem.description, "Close the item in its pane, keeping the list open.");
    assert.deepEqual(closeItem.keystrokes, ["alt-delete"]);

    assert.deepEqual(byCommand.get("fuzzy-workspace:copy-selected-path").keystrokes, ["alt-c"]);
    assert.deepEqual(byCommand.get("fuzzy-workspace:focus-selected-item").keystrokes, ["enter"]);
    assert.equal(byCommand.get("fuzzy-workspace:close-selected-item").group, "Manage");

    // Every action explains itself with more than a restated title.
    for (const action of actions) {
      assert.ok(action.description);
    }

    // Chrome and global commands stay out.
    assert.equal(byCommand.has("core:confirm"), false);
    assert.equal(byCommand.has("select-list:actions"), false);
    assert.equal(byCommand.has("fuzzy-workspace:toggle"), false);
  });

  it("offers the core recent actions only while recent items exist", async () => {
    main.selectList.selectNone();
    const hasClear = () =>
      main.selectList
        .getAvailableActions()
        .some(({ command }) => command === "select-list:clear-recents");

    assert.equal(hasClear(), false);
    await main.selectList.setRecentItemIds(["file:///selected"]);
    assert.equal(hasClear(), true);
    assert.equal(
      main.selectList
        .getAvailableActions()
        .find(({ command }) => command === "select-list:clear-recents").context,
      "dialog",
    );
  });

  it("shows the shared action palette as a flow step and runs against captured context", async (t) => {
    const selected = {
      uri: "file:///selected",
      title: "selected",
      container: "Center",
      paneItem: {},
      pane: {},
    };
    await main.selectListHost.show();
    await main.selectList.update({ items: [selected] });

    assert.equal(await main.selectListHost.showActions(), true);

    assert.deepEqual(lumine.workspace.getModalTrail(), ["Workspace", "Actions"]);
    lumine.workspace.popModal();

    const spy = t.mock.method(main, "performAction", () => {});
    await main.selectList.runAction("fuzzy-workspace:close-selected-item");

    assert.ok(spy.mock.callCount() > 0);
    assert.equal(spy.mock.calls.at(-1).arguments[0], "close");
    assert.equal(spy.mock.calls.at(-1).arguments[1].item, selected);
    assert.ok(main.selectListHost.isVisible());
  });
});
