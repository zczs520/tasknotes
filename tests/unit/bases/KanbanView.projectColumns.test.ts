import { KanbanView } from "../../../src/bases/KanbanView";
import { getSwimLaneVisibilityKey } from "../../../src/bases/kanbanSwimLaneVisibility";

function setup(lane = "note.tags") {
	const container = document.body.createDiv();
	const values = new Map<string, unknown>([
		["swimLane", lane],
		["timeFilterPreset", "today"],
		["explodeListColumns", false],
		["pinnedColumns", "open"],
		[getSwimLaneVisibilityKey("Hidden"), false],
	]);
	const view = new KanbanView({}, container, {
		app: {},
		settings: { fieldMapping: {} },
		i18n: { translate: (key: string) => key },
		fieldMapper: { toUserField: (key: string) => key },
		statusManager: { getStatusOrder: () => 0 },
	} as any) as any;
	Object.assign(view, {
		searchContainerEl: container,
		config: {
			get: (key: string) => values.get(key),
			set: (key: string, value: unknown) => values.set(key, value),
			getAsPropertyId: (key: string) => values.get(key),
		},
		dataAdapter: { getGroupedData: () => [], getSortConfig: () => [] },
	});
	view.render = () => {
		view.readViewOptions();
		view.setupLayoutSwitch();
	};
	view.render();
	container.querySelector<HTMLButtonElement>('[data-layout="project"]')!.click();
	return { view, values, container };
}

it.each(["columnOrder", "swimLaneOrder"])("stages and confirms %s in the lane selector", (setting) => {
	const { view, values, container } = setup();
	if (setting === "swimLaneOrder") {
		container.querySelector<HTMLButtonElement>('[data-layout="default"]')!.click();
	}
	const previous = JSON.stringify({ "note.tags": ["A", "Absent", "B", "C"] });
	values.set(setting, previous);
	view.render();
	view.setupLaneSelector(["A", "B", "C"]);
	const menu = container.querySelector<HTMLDetailsElement>(".tn-lane-selector")!;
	const names = () => Array.from(menu.querySelectorAll(".tn-lane-name"), (node) => node.textContent);
	menu.open = true;
	const last = menu.querySelectorAll("button[role=checkbox]")[2];
	last.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", altKey: true }));
	expect(names()).toEqual(["A", "C", "B"]);
	expect(values.get(setting)).toBe(previous);
	menu.querySelector<HTMLButtonElement>(".tn-lane-actions button")!.click();
	expect(names()).toEqual(["A", "B", "C"]);
	menu.open = true;
	const start = new Event("dragstart", { bubbles: true });
	Object.assign(start, { dataTransfer: { setData: jest.fn(), setDragImage: jest.fn() } });
	last.querySelector(".tn-lane-grip")!.dispatchEvent(start);
	menu.querySelector("button[role=checkbox]")!.dispatchEvent(new MouseEvent("drop", { clientY: -1 }));
	expect(names()).toEqual(["C", "A", "B"]);
	menu.querySelector<HTMLButtonElement>(".tn-lane-actions .mod-cta")!.click();
	expect(JSON.parse(values.get(setting) as string)["note.tags"]).toEqual(["C", "Absent", "A", "B"]);
	expect(values.has(getSwimLaneVisibilityKey("C"))).toBe(false);
});

it("keeps lane choices when search and layout controls are hidden", () => {
	const { view, values, container } = setup();
	values.set("enableSearch", false);
	values.set("showLayoutSwitch", false);
	view.render();
	view.setupTimeFilterControls();
	view.setupLaneSelector(["A", "Hidden"]);
	expect(container.querySelector(".tn-kanban-layout-switch")).toBeNull();
	expect(container.querySelector(".tn-kanban-time-filter")).toBeTruthy();
	const menu = container.querySelector<HTMLDetailsElement>(".tn-lane-selector")!;
	menu.open = true;
	const rows = menu.querySelectorAll<HTMLButtonElement>('[role="checkbox"]');
	expect(rows[1].getAttribute("aria-checked")).toBe("false");
	rows[1].querySelector("span")!.click();
	rows[0].click();
	expect(values.get(getSwimLaneVisibilityKey("Hidden"))).toBe(false);
	expect(menu.open).toBe(true);
	menu.querySelector<HTMLButtonElement>(".tn-lane-actions button")!.click();
	expect(menu.open).toBe(false);
	expect(rows[1].getAttribute("aria-checked")).toBe("false");
	menu.open = true;
	rows[0].click();
	const search = menu.querySelector<HTMLInputElement>(".tn-lane-search")!;
	search.value = "hid";
	search.dispatchEvent(new Event("input"));
	expect(rows[0].hidden).toBe(true);
	rows[1].click();
	menu.querySelector<HTMLButtonElement>(".tn-lane-actions .mod-cta")!.click();
	expect(menu.open).toBe(false);
	expect(values.get(getSwimLaneVisibilityKey("A"))).toBe(false);
	expect(values.get(getSwimLaneVisibilityKey("Hidden"))).toBe(true);
	values.set("showTimeFilter", false);
	view.render();
	view.setupTimeFilterControls();
	expect(container.querySelector(".tn-kanban-time-filter")).toBeNull();
});

it("keeps project visibility on columns and groups multiple tags and unassigned tasks by status", async () => {
	const { view } = setup();
	const tasks = [
		{ path: "a.md", tags: ["A", "B"], status: "open" },
		{ path: "b.md", tags: [], status: "done" },
		{ path: "c.md", tags: ["Hidden"], status: "waiting" },
	];
	const props = new Map();
	const property = view.getGroupByPropertyId();
	expect(property).toBe("note.tags");
	const groups = view.groupTasks(tasks, property, props);
	view.renderSwimLaneTable = jest.fn();
	await view.renderWithSwimLanes(groups, tasks, groups, tasks, props, property);
	const [rows, keys] = view.renderSwimLaneTable.mock.calls[0];
	expect(keys).toEqual(["A", "B", "None"]);
	expect(rows.get("open").get("A")).toEqual([tasks[0]]);
	expect(rows.get("open").get("B")).toEqual([tasks[0]]);
	expect(rows.get("done").get("None")).toEqual([tasks[1]]);
	expect(rows.has("waiting")).toBe(false);
});

it("sorts project headers by filtered count, preserving lane ties and manual overrides", async () => {
	const { view, values } = setup("file.tags");
	const tasks = [
		{ path: "a", tags: ["A", "C"], status: "open" },
		{ path: "b", tags: ["B"], status: "open" },
		{ path: "c", tags: ["B"], status: "done" },
	];
	const board = [...tasks, { path: "d", tags: ["D"], status: "open" }];
	const props = new Map();
	values.set("swimLaneOrder", JSON.stringify({ "file.tags": ["D", "C", "A", "B"] }));
	view.renderSwimLaneTable = jest.fn();
	const columns = async () => {
		view.render();
		const groups = view.groupTasks(tasks, "file.tags", props);
		await view.renderWithSwimLanes(groups, tasks, groups, tasks, props, "file.tags", board);
		return view.renderSwimLaneTable.mock.lastCall[1];
	};
	expect(await columns()).toEqual(["B", "C", "A", "D"]);
	values.set("columnOrder", JSON.stringify({ "file.tags": ["A", "C", "D", "B"] }));
	expect(await columns()).toEqual(["A", "C", "D", "B"]);
});

it("retains empty project creation targets on a day without tasks unless hidden", async () => {
	const { view } = setup();
	const tasks = [{ path: "a.md", tags: ["A", "Hidden"], status: "open" }];
	view.renderSwimLaneTable = jest.fn();
	for (const hide of [false, true]) {
		view.hideEmptyColumns = hide;
		await view.renderWithSwimLanes(new Map(), [], new Map(), [], new Map(), "note.tags", tasks);
		const [rows, keys] = view.renderSwimLaneTable.mock.lastCall;
		expect(keys).toEqual(hide ? [] : ["A"]);
		expect(rows.size).toBe(0);
	}
});

it("respects a projects lane and restores the original options without changing the date", () => {
	const { view, values, container } = setup("note.projects");
	expect(view.getGroupByPropertyId()).toBe("note.projects");
	expect(view.swimLanePropertyId).toBe("note.status");
	expect(view.explodeListColumns).toBe(true);
	container.querySelector<HTMLButtonElement>('[data-layout="default"]')!.click();
	expect(values.get("projectColumns")).toBe(false);
	expect(view.swimLanePropertyId).toBe("note.projects");
	expect(view.explodeListColumns).toBe(false);
	expect(values.get("timeFilterPreset")).toBe("today");
	expect(container.querySelectorAll(".tn-kanban-layout-switch")).toHaveLength(1);
});
