import fs from "fs";
import path from "path";

function readRepoFile(relativePath: string): string {
	return fs.readFileSync(path.resolve(__dirname, "../../..", relativePath), "utf8");
}

describe("TaskNotes Kanban Notion-style layout", () => {
	it("centers column groups without hiding the start of overflowing boards", () => {
		const css = readRepoFile("styles/kanban-notion.css");
		const board = css.match(/\.kanban-view__board \{([^}]+)\}/)?.[1];
		const swimlanes = css.match(/\.kanban-view__board--swimlanes \{([^}]+)\}/)?.[1];

		expect(board).toContain("justify-content: safe center;");
		expect(board).toContain("overflow: auto;");
		expect(swimlanes).toContain("align-items: safe center;");
		expect(swimlanes).toContain("justify-content: flex-start;");
	});

	it("keeps collapsed swimlane headings aligned to the configured column grid", () => {
		const css = readRepoFile("styles/kanban-notion.css");
		const collapsedSection = css.match(
			/\.kanban-view__swimlane-section--collapsed \{([^}]+)\}/
		)?.[1];
		const source = readRepoFile("src/bases/KanbanView.ts");

		expect(collapsedSection).toContain(
			"min-width: var(--kanban-swimlane-grid-width, max-content);"
		);
		expect(source).toContain('"--kanban-swimlane-grid-width"');
	});

	it("keeps hovered card corners flush with the board background", () => {
		const css = readRepoFile("styles/kanban-notion.css");
		const hoveredCard = css.match(
			/\.kanban-view__card-wrapper:hover > \.task-card\[data-status-tone\] \{([^}]+)\}/
		)?.[1];
		const hoveredActiveCard = css.match(
			/\.kanban-view__card-wrapper:hover > \.task-card\.task-card--actively-tracked \{([^}]+)\}/
		)?.[1];

		expect(hoveredCard).toContain("box-shadow: none;");
		expect(hoveredActiveCard).toContain("box-shadow: none;");
	});

	it("loads its scoped skin after the shared Bases styles", () => {
		const buildManifest = readRepoFile("build-css.mjs");
		const sharedStyles = buildManifest.indexOf("styles/bases-views.css");
		const kanbanSkin = buildManifest.indexOf("styles/kanban-notion.css");

		expect(sharedStyles).toBeGreaterThan(-1);
		expect(kanbanSkin).toBeGreaterThan(sharedStyles);

		const css = readRepoFile("styles/kanban-notion.css");
		expect(css).toContain(".tasknotes-plugin.tn-tasknotesKanban");
		expect(css).toContain(".kanban-view__swimlane-section--collapsed");
		expect(css).toContain(".kanban-view__card-wrapper > .task-card");
		expect(css).toContain(".kanban-view__add-task-label");
		expect(css).toContain(".kanban-view__swimlane-drag-handle");
		expect(css).toContain(".task-card__metadata-property--file\\.name");
		expect(css).toContain(".task-card__details-indicator");
		expect(css).toContain(".task-card__metadata-property--file\\.tags");
		expect(css).not.toContain(".bases-toolbar");
	});

	it("renders collapsible swimlane sections and readable creation actions", () => {
		const source = readRepoFile("src/bases/KanbanView.ts");

		expect(source).toContain('cls: "kanban-view__swimlane-section"');
		expect(source).toContain("const collapseKey = JSON.stringify([this.swimLanePropertyId, swimLaneKey])");
		expect(source).toContain("this.collapsedSwimLanes.add(collapseKey)");
		expect(source).toContain("this.setupSwimLaneSectionDragHandlers");
		expect(source).toContain('this.config.set("swimLaneOrder"');
		expect(source).toContain("showSecondaryBadges: false");
		expect(source).toContain("openEditOnAnyClick: true");
		expect(source).toContain("interactiveTags: false");
		expect(source).toContain("filterKanbanTasksByTime");
		expect(source).toContain('private timeFilterField: KanbanTimeFilterField = "scheduled"');
		expect(source).toContain("showTimeFilterFieldMenu");
		expect(source).toContain("const app = this.app || this.plugin.app");
		expect(source).toContain("open-kanban-custom-time-filter");
		expect(source).toContain('translate("views.kanban.tagsLabel")');
		expect(source).toContain('cls: "kanban-view__add-task-label"');
		expect(source).toContain('translate("views.kanban.newTask")');
		expect(source).toContain("An empty date period still");
		expect(source).not.toContain("this.renderEmptyState();");
	});
});
