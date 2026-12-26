const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");
const { CompositeDisposable } = require("lumine");

describe("fuzzy-workspace saved file alternatives", () => {
  let main, editor, host, list, window, pane, leases, external;
  const filename = path.join(__dirname, "../..", "README.md");

  beforeEach(async () => {
    globalThis.attachToDOM(lumine.workspace.getElement());
    editor = await lumine.workspace.open(filename, { opener: "text-editor" });
    window = lumine.workspace.getMainWindow();
    pane = lumine.workspace.getActivePane().splitRight();
    pane.activate();
    main = (await lumine.packages.activatePackage("fuzzy-workspace")).mainModule;
    external = (await lumine.packages.activatePackage("open-external")).mainModule;
    host = main.ensureSelectList(window);
    list = host.getModel();
    leases = new CompositeDisposable();
    await host.show();
    await list.selectItem(list.getItems().find((item) => item.paneItem === editor));
  });

  afterEach(async () => {
    leases.dispose();
    await lumine.packages.deactivatePackage("fuzzy-workspace");
  });

  async function click(modifiers) {
    const done = new Promise((resolve) => {
      const lease = list.onDidFinishAction((result) => {
        lease.dispose();
        resolve(result);
      });
    });
    list
      .getElement()
      .querySelector('[role="option"].selected')
      .dispatchEvent(
        new MouseEvent("click", {
          bubbles: true,
          cancelable: true,
          button: 0,
          ...modifiers,
        }),
      );
    return done;
  }

  it("opens the chooser for the selected file in the pane captured when the list opened", async (t) => {
    await lumine.packages.deactivatePackage("launcher");
    const choose = t.mock.fn(async () => {});
    leases.add(lumine.packages.serviceHub.provide("launcher", "1.0.0", { open: choose }));
    lumine.workspace
      .getPanes()
      .find((candidate) => candidate !== pane)
      .activate();
    assert.equal((await click({ altKey: true })).status, "success");
    assert.deepEqual(
      choose.mock.calls.map((call) => call.arguments),
      [[{ path: filename, pane }]],
    );
  });

  it("cleans up only the retired Launcher provider and accepts a later provider", async (t) => {
    await lumine.packages.deactivatePackage("launcher");
    const item = list.getSelectedItem();
    const previous = t.mock.fn(async () => {});
    const next = t.mock.fn(async () => {});
    const firstEdge = lumine.packages.serviceHub.provide("launcher", "1.0.0", { open: previous });
    leases.add(firstEdge);
    firstEdge.dispose();

    await assert.rejects(
      main.performFileAction(item, "with", undefined, window),
      (error) =>
        error instanceof Error && error.message === "The Launcher package is not available.",
    );

    leases.add(lumine.packages.serviceHub.provide("launcher", "1.0.0", { open: next }));
    await main.performFileAction(item, "with", undefined, window);
    assert.equal(previous.mock.callCount(), 0);
    assert.deepEqual(
      next.mock.calls.map((call) => call.arguments),
      [[{ path: filename, pane }]],
    );
  });

  for (const [serviceName, mode, method] of [
    ["launcher", "with", "open"],
    ["open-external", "external", "openExternal"],
  ]) {
    it(`restores the previous ${serviceName} provider for new actions without replaying an open`, async (t) => {
      await lumine.packages.deactivatePackage(serviceName);
      const item = list.getSelectedItem();
      const result = Promise.withResolvers();
      const oldOpen = t.mock.fn(async () => "older result");
      const mockResult = result.promise;
      const newOpen = t.mock.fn(() => mockResult);
      const older = { [method]: oldOpen };
      const hub = lumine.packages.serviceHub;
      const first = hub.provide(serviceName, "1.0.0", older);
      const second = hub.provide(serviceName, "1.0.0", { [method]: newOpen });
      leases.add(first, second);

      const handedOff = main.performFileAction(item, mode, undefined, window);
      second.dispose();
      assert.equal(await main.performFileAction(item, mode, undefined, window), "older result");
      result.resolve("newer result");
      assert.equal(await handedOff, "newer result");

      const duplicate = hub.provide(serviceName, "1.0.0", older);
      leases.add(duplicate);
      first.dispose();
      assert.equal(await main.performFileAction(item, mode, undefined, window), "older result");
      duplicate.dispose();
      await assert.rejects(
        main.performFileAction(item, mode, undefined, window),
        (error) => error instanceof Error && /not available/.test(error.message),
      );
      const target = mode === "with" ? { path: filename, pane } : filename;
      assert.deepEqual(
        newOpen.mock.calls.map((call) => call.arguments),
        [[target]],
      );
      assert.deepEqual(
        oldOpen.mock.calls.map((call) => call.arguments),
        [[target], [target]],
      );
    });
  }

  for (const modifiers of [{ shiftKey: true }, { ctrlKey: true, shiftKey: true }]) {
    it(`selects without opening for ${modifiers.ctrlKey ? "Ctrl+Shift" : "Shift"}-click`, async (t) => {
      const selected = list.getItems()[0];
      await list.selectNone();
      const open = t.mock.method(lumine.workspace, "open");
      const action = t.mock.method(list, "runAction");
      const event = new MouseEvent("click", {
        bubbles: true,
        cancelable: true,
        button: 0,
        ...modifiers,
      });
      list.getElement().querySelector('[role="option"]').dispatchEvent(event);
      await Promise.resolve();

      assert.equal(event.defaultPrevented, true);
      assert.equal(list.getSelectedItem(), selected);
      assert.equal(action.mock.callCount(), 0);
      assert.equal(open.mock.callCount(), 0);
      assert.equal(host.isVisible(), true);
    });
  }

  it("routes Ctrl+Alt-click and Alt+Shift-click through the external service", async (t) => {
    const open = t.mock.method(external, "openExternal", async () => "");
    const show = t.mock.method(external, "showInFolder", async () => "");
    const workspaceOpen = t.mock.method(lumine.workspace, "open");
    assert.equal((await click({ ctrlKey: true, altKey: true })).status, "success");
    await host.show();
    await list.selectItem(list.getItems().find((item) => item.paneItem === editor));
    assert.equal((await click({ altKey: true, shiftKey: true })).status, "success");
    assert.deepEqual(
      open.mock.calls.map((call) => call.arguments),
      [[filename]],
    );
    assert.deepEqual(
      show.mock.calls.map((call) => call.arguments),
      [[filename]],
    );
    assert.equal(workspaceOpen.mock.callCount(), 0);
  });

  it("uses the remaining external provider and reports when none is available", async (t) => {
    await lumine.packages.deactivatePackage("open-external");
    const item = list.getSelectedItem();
    const retired = t.mock.fn(async () => "");
    const current = t.mock.fn(async () => "");
    const hub = lumine.packages.serviceHub;
    const first = hub.provide("open-external", "1.0.0", {
      openExternal: retired,
      showInFolder: retired,
    });
    const second = hub.provide("open-external", "1.0.0", {
      openExternal: current,
      showInFolder: current,
    });
    leases.add(first, second);

    first.dispose();
    await main.performFileAction(item, "external", undefined, window);
    assert.equal(retired.mock.callCount(), 0);
    assert.deepEqual(
      current.mock.calls.map((call) => call.arguments),
      [[filename]],
    );

    second.dispose();
    const message = "The Open External service is not available.";
    await assert.rejects(list.runAction("fuzzy-workspace:show-selected-in-folder"), { message });
    assert.deepEqual(list.getStatus(), { type: "error", message });
    assert.equal(current.mock.callCount(), 1);
  });

  it("keeps an unsaved item's primary activation and does not pretend it has a disk path", async () => {
    await host.hide();
    const unsaved = await lumine.workspace.open();
    unsaved.setText("unsaved");
    await host.show();
    await list.selectItem(list.getItems().find((item) => item.paneItem === unsaved));
    assert.equal(
      (await list.runAction("fuzzy-workspace:open-selected-with")).status,
      "unavailable",
    );
    assert.equal((await list.confirmSelection()).status, "success");
    assert.equal(lumine.workspace.getActivePaneItem(), unsaved);
  });

  it("resolves chooser, external and reveal keys without a separate pending binding", () => {
    const target = list.getQueryEditor().getElement();
    for (const [keystrokes, command] of [
      ["alt-enter", "fuzzy-workspace:open-selected-with"],
      ["ctrl-alt-enter", "fuzzy-workspace:open-selected-external"],
      ["alt-shift-enter", "fuzzy-workspace:show-selected-in-folder"],
    ])
      assert.equal(lumine.keymaps.findKeyBindings({ target, keystrokes })[0]?.command, command);
    for (const keystrokes of ["shift-enter", "ctrl-shift-enter"])
      assert.equal(
        lumine.keymaps
          .findKeyBindings({ target, keystrokes })
          .some((binding) => binding.command.startsWith("fuzzy-workspace:")),
        false,
      );
  });
});
