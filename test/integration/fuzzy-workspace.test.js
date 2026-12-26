const { describe, afterEach, beforeEach, it } = require("node:test");
const assert = require("node:assert/strict");
const main = require("../../lib/main");

describe("fuzzy-workspace", () => {
  let list;

  afterEach(() => {
    if (list) list.destroy();
    list = null;
  });

  // Render through a real list so the row is the one a user would see: the
  // package returns a descriptor and decorates the result in didRender, and
  // neither half is exercised by returning the descriptor alone.
  function renderRow(item) {
    list = lumine.workspace.buildSelectList({
      items: [item],
      getItemId: () => "item",
      search: { getFilterText: (i) => i.title },
      renderItem: (i, options) => main.renderItem(i, options),
    });
    return list.getElement().querySelector("li");
  }

  describe("renderItem", () => {
    let editor, pane;

    beforeEach(async () => {
      editor = await lumine.workspace.open();
      pane = lumine.workspace.getActivePane();
    });

    it("renders the title over the container as a two-line row", () => {
      const row = renderRow({
        paneItem: editor,
        pane,
        container: "Center",
        active: false,
        title: "untitled",
        uri: undefined,
      });

      assert.equal(row.classList.contains("two-lines"), true);
      assert.equal(row.querySelector(".primary-text").textContent, "untitled");
      assert.equal(row.querySelector(".secondary-line").textContent, "Center");
    });

    it("shows the uri instead of the container when the item has one", () => {
      const row = renderRow({
        paneItem: editor,
        pane,
        container: "Center",
        active: false,
        title: "sample.js",
        uri: "/tmp/sample.js",
      });

      assert.equal(row.querySelector(".secondary-line").textContent, "/tmp/sample.js");
    });

    it("marks the active item so the theme can pick it out", () => {
      const active = renderRow({
        paneItem: editor,
        pane,
        container: "Center",
        active: true,
        title: "untitled",
      });
      assert.equal(active.classList.contains("active-item"), true);

      const inactive = renderRow({
        paneItem: editor,
        pane,
        container: "Center",
        active: false,
        title: "untitled",
      });
      assert.equal(inactive.classList.contains("active-item"), false);
    });

    it("applies the icon and the container key to the finished row", () => {
      const row = renderRow({
        paneItem: editor,
        pane,
        container: "Bottom Dock",
        active: false,
        title: "untitled",
      });

      // Both are done in didRender, which only runs once the row exists.
      const line = row.querySelector(".primary-line");
      assert.equal(line.dataset.container, "Bottom Dock");
      assert.equal(line.classList.contains("icon"), true);
    });

    it("highlights the matched characters of the title", async () => {
      list = lumine.workspace.buildSelectList({
        items: [{ paneItem: editor, pane, container: "Center", active: false, title: "untitled" }],
        getItemId: () => "item",
        search: { getFilterText: (i) => i.title },
        renderItem: (i, options) => main.renderItem(i, options),
      });

      list.getElement();
      await list.setQuery("unt");

      const matched = list.getElement().querySelectorAll(".character-match");
      assert.ok(matched.length > 0);
      assert.equal(matched[0].textContent, "unt");
    });
  });
});
