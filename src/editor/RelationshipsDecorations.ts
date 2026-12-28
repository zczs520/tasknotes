/**
 * Relationships Decorations
 *
 * ARCHITECTURAL NOTE:
 * This implementation uses direct DOM manipulation to inject relationships widgets into
 * the CodeMirror editor, rather than using CodeMirror's official Panel or Decoration APIs.
 *
 * WHY THIS APPROACH:
 * - CodeMirror Panel API: Designed for editor chrome (toolbars, status bars), always positions
 *   content at the very top or bottom of the editor, cannot be positioned within document flow
 * - CodeMirror Decoration API: Had cursor interaction issues where widgets interfered with
 *   text editing and cursor positioning
 * - DOM Manipulation: Allows precise positioning within document (after frontmatter/task card
 *   or before backlinks) without interfering with CodeMirror's text editing
 *
 * RISKS & LIMITATIONS:
 * - Relies on undocumented DOM structure (.cm-sizer, .metadata-container classes)
 * - May break with CodeMirror or Obsidian updates
 * - Bypasses CodeMirror's rendering pipeline
 * - No automatic cleanup from CodeMirror
 * - Widget ordering depends on finding sibling elements in DOM
 *
 * MITIGATION:
 * - Comprehensive null checks and error handling
 * - Defensive DOM queries with fallbacks
 * - Manual cleanup in destroy() lifecycle
 * - Orphaned widget cleanup
 * - CSS classes instead of inline styles for theme compatibility
 * - Event coordination with task card widget for consistent ordering
 *
 * ALTERNATIVES CONSIDERED:
 * - Panel API: Would position above all content including properties (not suitable)
 * - Decoration API: Caused cursor interaction problems (original issue)
 * - Markdown Post-Processor: Only works in reading mode, not live preview
 *
 * If this breaks in future, consider:
 * 1. Engaging with Obsidian/CodeMirror community for proper API
 * 2. Creating feature request for "content panels" in CodeMirror
 * 3. Using Obsidian's registerMarkdownPostProcessor for reading mode only
 */

import { EditorView, PluginValue, ViewPlugin, ViewUpdate } from "@codemirror/view";
import {
	Component,
	EventRef,
	MarkdownView,
	TFile,
	editorInfoField,
	MarkdownRenderer,
	WorkspaceLeaf,
} from "obsidian";
import { Extension } from "@codemirror/state";

import TaskNotesPlugin from "../main";
import { EVENT_TASK_DELETED, EVENT_TASK_UPDATED, type TaskInfo, type TimeEntry } from "../types";
import { EVENT_DEPENDENCY_CACHE_CHANGED } from "../utils/DependencyCache";
import {
	ReadingModeInjectionContext,
	ReadingModeInjectionScheduler,
} from "./ReadingModeInjectionScheduler";
import {
	shouldSkipMarkdownWidgetEditor,
	shouldSkipMarkdownWidgetLeaf,
} from "./MarkdownWidgetContext";
import { insertAfterElement, insertAfterMetadataOrHeader } from "./MarkdownWidgetInsertion";
import { FilterUtils } from "../utils/FilterUtils";
import { collectCacheTags } from "../utils/tagExtraction";
import { getProjectPropertyFilter, matchesProjectProperty } from "../utils/projectFilterUtils";
import { createTaskNotesLogger } from "../utils/tasknotesLogger";
import { formatTimeStatisticsDuration } from "../utils/timeStatistics";

const tasknotesLogger = createTaskNotesLogger({ tag: "Editor/RelationshipsDecorations" });

// CSS class for identifying plugin-generated elements
const CSS_RELATIONSHIPS_WIDGET = "tasknotes-relationships-widget";

// Event to listen for task card injection
const EVENT_TASK_CARD_INJECTED = "task-card-injected";

// Interface to track component lifecycle
interface HTMLElementWithComponent extends HTMLElement {
	component?: Component;
}

function isChineseInterface(plugin: TaskNotesPlugin): boolean {
	return plugin.i18n.getCurrentLocale() === "zh";
}

function getTimeEntryEnd(entry: TimeEntry, now: Date): Date | null {
	const end = entry.endTime ? new Date(entry.endTime) : now;
	return Number.isFinite(end.getTime()) ? end : null;
}

function getTimeEntryStart(entry: TimeEntry): Date | null {
	const start = new Date(entry.startTime);
	return Number.isFinite(start.getTime()) ? start : null;
}

export function getTaskNoteTimeEntryDurationMs(entry: TimeEntry, now = new Date()): number {
	const start = getTimeEntryStart(entry);
	const end = getTimeEntryEnd(entry, now);
	if (!start || !end) return 0;
	return Math.max(0, end.getTime() - start.getTime());
}

export function getTaskNoteTotalTrackedDurationMs(
	entries: readonly TimeEntry[],
	now = new Date()
): number {
	return entries.reduce((total, entry) => total + getTaskNoteTimeEntryDurationMs(entry, now), 0);
}

function formatTaskNoteTime(date: Date | null): string {
	if (!date) return "—";
	return new Intl.DateTimeFormat(undefined, {
		hour: "2-digit",
		minute: "2-digit",
		hour12: false,
	}).format(date);
}

function formatTaskNoteDate(date: Date | null, isChinese: boolean): string {
	if (!date) return "—";
	return new Intl.DateTimeFormat(isChinese ? "zh-CN" : undefined, {
		month: "2-digit",
		day: "2-digit",
		weekday: "short",
	}).format(date);
}

export function refreshLiveDurations(
	container: HTMLElement,
	isChinese: boolean,
	now = new Date()
): void {
	container.querySelectorAll<HTMLElement>("[data-tasknotes-entry-start]").forEach((element) => {
		const startTime = element.dataset.tasknotesEntryStart;
		if (!startTime) return;
		const duration = getTaskNoteTimeEntryDurationMs(
			{
				startTime,
				endTime: element.dataset.tasknotesEntryEnd || undefined,
			},
			now
		);
		element.textContent = formatTimeStatisticsDuration(duration, isChinese);
	});
	const total = container.querySelector<HTMLElement>("[data-tasknotes-time-total]");
	if (total) {
		const entries = Array.from(
			container.querySelectorAll<HTMLElement>("[data-tasknotes-entry-start]")
		).map((element) => ({
			startTime: element.dataset.tasknotesEntryStart ?? "",
			endTime: element.dataset.tasknotesEntryEnd || undefined,
		}));
		total.textContent = formatTimeStatisticsDuration(
			getTaskNoteTotalTrackedDurationMs(entries, now),
			isChinese
		);
	}
}

function createTimeEntriesCard(plugin: TaskNotesPlugin, task: TaskInfo): HTMLElement {
	const isChinese = isChineseInterface(plugin);
	const entries = [...(task.timeEntries ?? [])].reverse();
	const card = activeDocument.createElement("section");
	card.className = "tasknotes-note-footer__card tasknotes-note-footer__time-card";

	const header = card.createDiv({ cls: "tasknotes-note-footer__header" });
	const heading = header.createDiv({ cls: "tasknotes-note-footer__heading" });
	heading.createEl("h3", { text: isChinese ? "计时记录" : "Time entries" });
	heading.createSpan({
		cls: "tasknotes-note-footer__count",
		text: isChinese ? `${entries.length} 段` : `${entries.length} sessions`,
	});
	header.createSpan({
		cls: "tasknotes-note-footer__total",
		attr: { "data-tasknotes-time-total": "true" },
		text: formatTimeStatisticsDuration(getTaskNoteTotalTrackedDurationMs(entries), isChinese),
	});
	const editButton = header.createEl("button", {
		cls: "tasknotes-note-footer__edit-time",
		text: isChinese ? "编辑时间记录" : "Edit time entries",
		attr: {
			type: "button",
			"aria-label": isChinese ? "编辑时间记录" : "Edit time entries",
		},
	});
	editButton.addEventListener("click", (event) => {
		event.preventDefault();
		event.stopPropagation();
		plugin.openTimeEntryEditor(task);
	});

	if (entries.length === 0) {
		card.createDiv({
			cls: "tasknotes-note-footer__empty",
			text: isChinese
				? "还没有计时记录。开始计时后，每一段投入都会出现在这里。"
				: "No time entries yet. Start tracking to add your first session.",
		});
		return card;
	}

	const table = card.createDiv({ cls: "tasknotes-note-footer__time-table" });
	const tableHeader = table.createDiv({
		cls: "tasknotes-note-footer__time-row tasknotes-note-footer__time-row--header",
	});
	for (const label of isChinese
		? ["日期", "开始", "结束", "时长", "备注"]
		: ["Date", "Start", "End", "Duration", "Note"]) {
		tableHeader.createSpan({ text: label });
	}

	for (const entry of entries) {
		const start = getTimeEntryStart(entry);
		const end = getTimeEntryEnd(entry, new Date());
		const row = table.createDiv({ cls: "tasknotes-note-footer__time-row" });
		if (!entry.endTime) {
			row.addClass("is-active");
		}
		row.createSpan({ text: formatTaskNoteDate(start, isChinese) });
		row.createSpan({ text: formatTaskNoteTime(start) });
		row.createSpan({
			cls: "tasknotes-note-footer__entry-end",
			text: entry.endTime ? formatTaskNoteTime(end) : isChinese ? "进行中" : "Running",
		});
		row.createSpan({
			cls: "tasknotes-note-footer__entry-duration",
			attr: {
				"data-tasknotes-entry-start": entry.startTime,
				"data-tasknotes-entry-end": entry.endTime ?? "",
			},
			text: formatTimeStatisticsDuration(getTaskNoteTimeEntryDurationMs(entry), isChinese),
		});
		row.createSpan({
			cls: "tasknotes-note-footer__entry-note",
			text: entry.description?.trim() || "—",
		});
	}

	return card;
}

function getHTMLElementChildren(element: HTMLElement): HTMLElement[] {
	return Array.from(element.children).filter((child): child is HTMLElement =>
		child.instanceOf(HTMLElement)
	);
}

type ProjectMarkerMetadata = {
	frontmatter?: Record<string, unknown> | null;
	tags?: Array<{ tag?: string }>;
};

export function isProjectNoteByAutosuggestMarkers(
	plugin: TaskNotesPlugin,
	metadata: ProjectMarkerMetadata | null | undefined
): boolean {
	const projectAutosuggest = plugin.settings.projectAutosuggest;
	if (!projectAutosuggest) {
		return false;
	}

	const requiredTags = projectAutosuggest.requiredTags ?? [];
	const hasPositiveTagRequirement = requiredTags.some((tag) => !tag.trim().startsWith("-"));
	if (
		hasPositiveTagRequirement &&
		FilterUtils.matchesTagConditions(collectCacheTags(metadata), requiredTags)
	) {
		return true;
	}

	const propertyFilter = getProjectPropertyFilter(projectAutosuggest);
	return propertyFilter.enabled && matchesProjectProperty(metadata?.frontmatter, propertyFilter);
}

function isProjectNoteForRelationships(
	plugin: TaskNotesPlugin,
	file: TFile,
	metadata: ProjectMarkerMetadata | null | undefined
): boolean {
	return Boolean(
		plugin.dependencyCache?.isFileUsedAsProject(file.path) ||
			isProjectNoteByAutosuggestMarkers(plugin, metadata)
	);
}

export function findRelationshipsBottomAnchor(container: HTMLElement): HTMLElement | null {
	const cmContent = container.querySelector<HTMLElement>(".cm-content");
	if (cmContent) {
		return cmContent.closest<HTMLElement>(".cm-contentContainer") ?? cmContent;
	}

	const children = getHTMLElementChildren(container).filter(
		(child) =>
			!child.classList.contains(CSS_RELATIONSHIPS_WIDGET) &&
			!child.classList.contains("embedded-backlinks") &&
			!child.classList.contains("markdown-preview-pusher") &&
			!child.classList.contains("mod-footer")
	);

	return children.length > 0 ? children[children.length - 1] : null;
}

function parsePixelValue(value: string): number | null {
	const parsed = Number.parseFloat(value);
	return Number.isFinite(parsed) ? parsed : null;
}

function getRelationshipsWidgetDefaultMarginTop(widget: HTMLElement): number {
	const ownerWindow = widget.ownerDocument.defaultView ?? window;
	const computedStyle = ownerWindow.getComputedStyle(widget);
	const marginTop = parsePixelValue(computedStyle.marginTop);
	if (marginTop !== null) {
		return marginTop;
	}

	const fontSize = parsePixelValue(computedStyle.fontSize);
	return fontSize !== null ? fontSize * 1.5 : 24;
}

function getVisibleElementBottom(element: HTMLElement): number | null {
	const rect = element.getBoundingClientRect();
	if (rect.width <= 0 && rect.height <= 0) {
		return null;
	}
	return rect.bottom;
}

function getRenderedElementBottom(element: HTMLElement): number | null {
	let bottom = getVisibleElementBottom(element);

	element.querySelectorAll<HTMLElement>("*").forEach((child) => {
		const childBottom = getVisibleElementBottom(child);
		if (childBottom !== null && (bottom === null || childBottom > bottom)) {
			bottom = childBottom;
		}
	});

	return bottom;
}

function getRenderedContentBottom(elements: HTMLElement[]): number | null {
	let bottom: number | null = null;

	for (const element of elements) {
		const elementBottom = getRenderedElementBottom(element);
		if (elementBottom !== null && (bottom === null || elementBottom > bottom)) {
			bottom = elementBottom;
		}
	}

	return bottom;
}

function getRenderedContentElements(cmContent: HTMLElement): HTMLElement[] {
	return getHTMLElementChildren(cmContent).filter(
		(child) =>
			!child.classList.contains("cm-gap") &&
			!child.classList.contains("cm-widgetBuffer") &&
			child.getAttribute("aria-hidden") !== "true"
	);
}

export function applyRelationshipsBottomOffset(container: HTMLElement, widget: HTMLElement): void {
	widget.style.removeProperty("--tn-relationships-widget-margin-top");

	const cmContent = container.querySelector<HTMLElement>(".cm-content");
	if (!cmContent) {
		return;
	}

	// Obsidian may render embeds, images, Bases, and other block widgets as
	// siblings of .cm-line. Only measuring lines can therefore pull the
	// relationships widget upward through those blocks after Live Preview
	// reflows. Exclude CodeMirror's virtual spacer elements, but measure every
	// real rendered content block and its descendants.
	const contentElements = getRenderedContentElements(cmContent);
	const contentBottom = getRenderedContentBottom(contentElements);
	const contentContainer = cmContent.closest<HTMLElement>(".cm-contentContainer");
	if (contentBottom === null || !contentContainer) {
		return;
	}

	const spacerGap = Math.max(
		0,
		Math.round(contentContainer.getBoundingClientRect().bottom - contentBottom)
	);
	if (spacerGap > 0) {
		const defaultMarginTop = getRelationshipsWidgetDefaultMarginTop(widget);
		const adjustedMarginTop = Math.round(defaultMarginTop - spacerGap);
		widget.style.setProperty("--tn-relationships-widget-margin-top", `${adjustedMarginTop}px`);
	}
}

export function insertRelationshipsWidgetAtBottom(
	container: HTMLElement,
	widget: HTMLElement
): void {
	const anchor = findRelationshipsBottomAnchor(container);
	if (anchor) {
		insertAfterElement(anchor, widget);
	} else {
		container.appendChild(widget);
	}
	applyRelationshipsBottomOffset(container, widget);
}

// Only structural changes require remounting the embedded Base. Its own data
// subscription handles task/relationship updates without losing view state.
function getRelationshipsRenderKey(plugin: TaskNotesPlugin, notePath: string): string {
	return JSON.stringify([
		notePath,
		plugin.i18n.getCurrentLocale(),
		plugin.settings.commandFileMapping["relationships"],
		plugin.settings.showRelationships,
		plugin.settings.showTimeEntriesInNote,
		Boolean(plugin.cacheManager.getCachedTaskInfoSync(notePath)),
	]);
}

function getTimeEntriesRenderKey(task: TaskInfo): string {
	return JSON.stringify(
		(task.timeEntries ?? []).map((entry) => [
			entry.startTime,
			entry.endTime ?? "",
			entry.description ?? "",
		])
	);
}

export function refreshRelationshipsWidget(
	widget: HTMLElement,
	plugin: TaskNotesPlugin,
	notePath: string
): boolean {
	if (widget.dataset.relationshipRenderKey !== getRelationshipsRenderKey(plugin, notePath)) {
		return false;
	}
	const task = plugin.cacheManager.getCachedTaskInfoSync(notePath);
	if (
		task &&
		plugin.settings.showTimeEntriesInNote &&
		widget.dataset.timeEntriesRenderKey !== getTimeEntriesRenderKey(task)
	) {
		const card = widget.querySelector(".tasknotes-note-footer__time-card");
		if (!card) return false;
		card.replaceWith(createTimeEntriesCard(plugin, task));
		widget.dataset.timeEntriesRenderKey = getTimeEntriesRenderKey(task);
	}
	return true;
}

/**
 * Helper function to create and render the relationships widget content
 */
export async function createRelationshipsWidget(
	plugin: TaskNotesPlugin,
	notePath: string
): Promise<HTMLElementWithComponent> {
	const container = activeDocument.createElement("div") as HTMLElementWithComponent;
	container.className = `tasknotes-plugin ${CSS_RELATIONSHIPS_WIDGET}`;

	container.setAttribute("contenteditable", "false");
	container.setAttribute("spellcheck", "false");
	container.setAttribute("data-widget-type", "relationships");
	container.dataset.relationshipSourcePath = notePath;
	container.dataset.relationshipRenderKey = getRelationshipsRenderKey(plugin, notePath);

	// Create component for lifecycle management
	const component = new Component();
	component.load();
	container.component = component;

	const task = plugin.cacheManager.getCachedTaskInfoSync(notePath);
	const footerGrid = container.createDiv({ cls: "tasknotes-note-footer" });
	if (task) {
		container.addClass("tasknotes-relationships-widget--task-note");
	}
	if (task && plugin.settings.showTimeEntriesInNote) {
		container.dataset.timeEntriesRenderKey = getTimeEntriesRenderKey(task);
		footerGrid.appendChild(createTimeEntriesCard(plugin, task));
	}

	if (!plugin.settings.showRelationships) {
		return container;
	}

	const relationshipsCard = footerGrid.createEl("section", {
		cls: "tasknotes-note-footer__card tasknotes-note-footer__relationships-card",
	});
	const relationshipHeader = relationshipsCard.createDiv({
		cls: "tasknotes-note-footer__header tasknotes-note-footer__relationships-header",
	});
	const relationshipHeading = relationshipHeader.createDiv({
		cls: "tasknotes-note-footer__heading",
	});
	relationshipHeading.createEl("h3", {
		text: task
			? isChineseInterface(plugin)
				? "子任务与关系"
				: "Subtasks & relationships"
			: isChineseInterface(plugin)
				? "关系"
				: "Relationships",
	});
	if (task) {
		relationshipHeader.createSpan({
			cls: "tasknotes-note-footer__hint",
			text: isChineseInterface(plugin)
				? "新建子任务会继承当前任务的标签和项目"
				: "New subtasks inherit this task's tags and projects",
		});
	}

	// Keep the configured Bases view as the source of truth for subtasks,
	// projects, occurrences, and dependency relationships.
	const basesContainer = activeDocument.createElement("div");
	basesContainer.className = "relationships__bases-container";
	relationshipsCard.appendChild(basesContainer);

	try {
		// Get the Bases file path from settings
		const basesFilePath = plugin.settings.commandFileMapping["relationships"];
		if (!basesFilePath) {
			const errorDiv = activeDocument.createElement("div");
			errorDiv.className = "relationships__error";
			errorDiv.textContent = "Relationships view not configured";
			basesContainer.appendChild(errorDiv);
			return container;
		}

		// Create an embed link to the Bases file
		const embedMarkdown = `![[${basesFilePath}]]`;

		await MarkdownRenderer.render(
			plugin.app,
			embedMarkdown,
			basesContainer,
			notePath, // Source path provides context for 'this' keyword
			component
		);
	} catch (error) {
		tasknotesLogger.error("[TaskNotes] Error rendering Bases view in relationships widget:", {
			category: "internal",
			operation: "rendering-bases-view-relationships-widget",
			error: error,
		});
		const errorDiv = activeDocument.createElement("div");
		errorDiv.className = "relationships__error";
		errorDiv.textContent = "Failed to load relationships view";
		basesContainer.appendChild(errorDiv);
	}

	return container;
}

class RelationshipsDecorationsPlugin implements PluginValue {
	private currentFile: unknown = null;
	private view: EditorView;
	private currentWidget: HTMLElementWithComponent | null = null;
	private widgetContainer: HTMLElement | null = null;
	private debounceTimer: number | null = null;
	private eventListeners: EventRef[] = [];
	private dependencyCacheEventListeners: EventRef[] = [];
	private injectionRunId = 0;
	private bottomOffsetFrame: number | null = null;
	private bottomContentResizeObserver: ResizeObserver | null = null;
	private bottomContentMutationObserver: MutationObserver | null = null;

	constructor(
		view: EditorView,
		private plugin: TaskNotesPlugin
	) {
		this.view = view;
		this.currentFile = this.getFileFromView(view);

		// Set up event listeners for coordination
		this.setupEventListeners();

		// Inject widget asynchronously after construction to avoid overlapping startup updates.
		this.debouncedInjectWidget(view);
	}

	update(update: ViewUpdate) {
		// Store the updated view reference
		this.view = update.view;

		// Check if file changed for this specific view
		const newFile = this.getFileFromView(update.view);
		if (newFile !== this.currentFile) {
			this.currentFile = newFile;
			this.debouncedInjectWidget(update.view);
		} else if (update.docChanged || update.geometryChanged || update.viewportChanged) {
			this.scheduleBottomOffsetRefresh();
		}
	}

	destroy() {
		this.injectionRunId++;

		// Clean up debounce timer
		if (this.debounceTimer) {
			window.clearTimeout(this.debounceTimer);
			this.debounceTimer = null;
		}
		if (this.bottomOffsetFrame !== null) {
			window.cancelAnimationFrame(this.bottomOffsetFrame);
			this.bottomOffsetFrame = null;
		}
		this.disconnectBottomContentObservers();

		// Clean up the widget and its component
		this.removeWidget();

		// Clean up event listeners
		this.eventListeners.forEach((listener) => {
			this.plugin.emitter.offref(listener);
		});
		this.eventListeners = [];

		this.dependencyCacheEventListeners.forEach((listener) => {
			this.plugin.dependencyCache?.offref(listener);
		});
		this.dependencyCacheEventListeners = [];
	}

	private setupEventListeners() {
		// Listen for task card injection to maintain proper widget order
		const taskCardListener = this.plugin.emitter.on(EVENT_TASK_CARD_INJECTED, () => {
			// Task card was injected, re-inject relationships to maintain order
			this.debouncedInjectWidget(this.view);
		});
		this.eventListeners.push(taskCardListener);

		// Listen for settings changes (might affect position or visibility)
		const settingsListener = this.plugin.emitter.on("settings-changed", () => {
			this.debouncedInjectWidget(this.view);
		});
		const taskUpdateListener = this.plugin.emitter.on(EVENT_TASK_UPDATED, () => {
			this.debouncedInjectWidget(this.view);
		});
		const taskDeleteListener = this.plugin.emitter.on(EVENT_TASK_DELETED, () => {
			this.debouncedInjectWidget(this.view);
		});
		this.eventListeners.push(settingsListener, taskUpdateListener, taskDeleteListener);

		const dependencyCacheListener = this.plugin.dependencyCache?.on(
			EVENT_DEPENDENCY_CACHE_CHANGED,
			() => {
				this.debouncedInjectWidget(this.view);
			}
		);
		if (dependencyCacheListener) {
			this.dependencyCacheEventListeners.push(dependencyCacheListener);
		}
	}

	private debouncedInjectWidget(view: EditorView): void {
		if (this.debounceTimer) window.clearTimeout(this.debounceTimer);
		this.debounceTimer = window.setTimeout(() => {
			this.debounceTimer = null;
			void this.injectWidget(view);
		}, 100);
	}

	private scheduleBottomOffsetRefresh(): void {
		if (
			!this.currentWidget ||
			!this.widgetContainer ||
			(this.plugin.settings.relationshipsPosition || "bottom") !== "bottom"
		) {
			return;
		}

		if (this.bottomOffsetFrame !== null) {
			window.cancelAnimationFrame(this.bottomOffsetFrame);
		}

		this.bottomOffsetFrame = window.requestAnimationFrame(() => {
			this.bottomOffsetFrame = null;
			if (this.currentWidget?.isConnected && this.widgetContainer?.isConnected) {
				applyRelationshipsBottomOffset(this.widgetContainer, this.currentWidget);
			}
		});
	}

	private disconnectBottomContentObservers(): void {
		this.bottomContentResizeObserver?.disconnect();
		this.bottomContentResizeObserver = null;
		this.bottomContentMutationObserver?.disconnect();
		this.bottomContentMutationObserver = null;
	}

	private observeBottomContent(container: HTMLElement): void {
		this.disconnectBottomContentObservers();

		const cmContent = container.querySelector<HTMLElement>(".cm-content");
		if (!cmContent || typeof ResizeObserver === "undefined") {
			return;
		}

		const resizeObserver = new ResizeObserver(() => {
			this.scheduleBottomOffsetRefresh();
		});
		const refreshObservedElements = () => {
			resizeObserver.disconnect();
			resizeObserver.observe(cmContent);
			for (const element of getRenderedContentElements(cmContent)) {
				resizeObserver.observe(element);
			}
		};

		refreshObservedElements();
		this.bottomContentResizeObserver = resizeObserver;

		this.bottomContentMutationObserver = new MutationObserver(() => {
			refreshObservedElements();
			this.scheduleBottomOffsetRefresh();
		});
		this.bottomContentMutationObserver.observe(cmContent, {
			childList: true,
			subtree: true,
		});
	}

	private getFileFromView(view: EditorView): unknown {
		try {
			// Get the file associated with this specific editor view
			const editorInfo = view.state.field(editorInfoField, false);
			return editorInfo?.file || null;
		} catch (error) {
			tasknotesLogger.debug("[TaskNotes] Error getting file from editor view:", {
				category: "persistence",
				operation: "getting-file-editor-view",
				error: error,
			});
			return null;
		}
	}

	private isTableCellEditor(view: EditorView): boolean {
		try {
			// Check if the editor is inside a table cell using DOM inspection
			const editorElement = view.dom;
			if (!editorElement) return false;

			if (shouldSkipMarkdownWidgetEditor(view)) return true;

			const tableCell = editorElement.closest("td, th");
			if (tableCell) return true;

			const obsidianTableWidget = editorElement.closest(".cm-table-widget");
			if (obsidianTableWidget) return true;

			const popover = editorElement.closest(".popover.hover-popover");
			if (popover) return true;

			const footnoteEmbed = editorElement.closest(".markdown-embed[data-type='footnote']");
			if (footnoteEmbed) return true;

			const editorInfo = view.state.field(editorInfoField, false);
			if (!editorInfo?.file) {
				let parent = editorElement.parentElement;
				let depth = 0;
				const MAX_DEPTH = 20; // Prevent infinite loops

				while (parent && parent !== activeDocument.body && depth < MAX_DEPTH) {
					if (
						parent.tagName === "TABLE" ||
						parent.tagName === "TD" ||
						parent.tagName === "TH" ||
						parent.classList.contains("markdown-rendered")
					) {
						return true;
					}
					if (
						parent.classList.contains("popover") ||
						parent.classList.contains("hover-popover")
					) {
						return true;
					}
					if (
						parent.classList.contains("markdown-embed") &&
						parent.getAttribute("data-type") === "footnote"
					) {
						return true;
					}
					parent = parent.parentElement;
					depth++;
				}
			}

			return false;
		} catch (error) {
			tasknotesLogger.debug("[TaskNotes] Error detecting table cell editor:", {
				category: "internal",
				operation: "detecting-table-cell-editor",
				error: error,
			});
			return false;
		}
	}

	private removeWidget(): void {
		if (this.bottomOffsetFrame !== null) {
			window.cancelAnimationFrame(this.bottomOffsetFrame);
			this.bottomOffsetFrame = null;
		}
		if (this.currentWidget) {
			// Unload the component
			this.currentWidget.component?.unload();
			// Remove from DOM
			this.currentWidget.remove();
			this.currentWidget = null;
		}
		this.disconnectBottomContentObservers();
		this.widgetContainer?.classList.remove("tn-has-relationships");
		this.widgetContainer = null;
	}

	private cleanupOrphanedWidgets(view: EditorView): void {
		try {
			// Remove any widget DOM that might exist from previous or overlapping instances.
			const container = view.dom.closest(".workspace-leaf-content");
			if (!container) {
				tasknotesLogger.debug(
					"[TaskNotes] Could not find workspace-leaf-content for orphan cleanup",
					{
						category: "stale-data",
						operation: "find-workspace-leaf-content-orphan-cleanup",
					}
				);
				return;
			}

			container.querySelectorAll(`.${CSS_RELATIONSHIPS_WIDGET}`).forEach((el) => {
				const holder = el as HTMLElementWithComponent;
				holder.component?.unload();
				el.remove();
			});
			this.currentWidget = null;
			this.widgetContainer = null;
		} catch (error) {
			tasknotesLogger.error("[TaskNotes] Error cleaning up orphaned relationships widgets:", {
				category: "stale-data",
				operation: "cleaning-up-orphaned-relationships-widgets",
				error: error,
			});
		}
	}

	private async injectWidget(view: EditorView): Promise<void> {
		const runId = ++this.injectionRunId;

		// Don't show note-level widgets in embedded or detached markdown editors
		if (this.isTableCellEditor(view)) {
			this.removeWidget();
			return;
		}

		try {
			// The footer exists when either relationships or task-note time entries are enabled.
			if (
				!this.plugin.settings.showRelationships &&
				!this.plugin.settings.showTimeEntriesInNote
			) {
				this.removeWidget();
				return;
			}

			// Get the current file
			const file = this.currentFile || this.getFileFromView(view);
			if (!(file instanceof TFile)) {
				this.removeWidget();
				return;
			}

			// Show widget in task notes OR project notes.
			// Get the file's frontmatter to check if it's a task or project
			let isTaskNote = false;
			let isProjectNote = false;
			const metadata = this.plugin.app.metadataCache.getFileCache(file);
			if (!metadata?.frontmatter) {
				isProjectNote = isProjectNoteForRelationships(this.plugin, file, metadata);
			} else {
				// Check if this is a task note
				isTaskNote = this.plugin.cacheManager.isTaskFile(metadata.frontmatter);
				isProjectNote = isProjectNoteForRelationships(this.plugin, file, metadata);
			}

			const shouldShowRelationships =
				this.plugin.settings.showRelationships && (isTaskNote || isProjectNote);
			const shouldShowTimeEntries =
				this.plugin.settings.showTimeEntriesInNote && isTaskNote;

			if (!shouldShowRelationships && !shouldShowTimeEntries) {
				// Not a task or project note - don't show relationships widget
				this.removeWidget();
				return;
			}

			const notePath = file.path;
			const position = shouldShowRelationships
				? this.plugin.settings.relationshipsPosition || "bottom"
				: "bottom";

			// Find .cm-sizer which contains the scrollable content area
			// RISK: This relies on CodeMirror's internal DOM structure
			const targetContainer = view.dom
				.closest(".markdown-source-view")
				?.querySelector<HTMLElement>(".cm-sizer");

			if (!targetContainer) {
				tasknotesLogger.warn(
					"[TaskNotes] Could not find .cm-sizer container for relationships widget",
					{
						category: "stale-data",
						operation: "find-cm-sizer-container-relationships-widget",
					}
				);
				return;
			}

			const existing = this.currentWidget;
			const reusable =
				existing?.parentElement === targetContainer &&
				refreshRelationshipsWidget(existing, this.plugin, notePath);
			const widget = reusable
				? existing
				: await createRelationshipsWidget(this.plugin, notePath);
			if (runId !== this.injectionRunId) {
				widget.component?.unload();
				widget.remove();
				return;
			}

			if (!reusable) {
				this.removeWidget();
				this.cleanupOrphanedWidgets(view);
			}

			// Store references
			this.currentWidget = widget;
			this.widgetContainer = targetContainer;
			targetContainer.classList.add("tn-has-relationships");

			// For "top" position, insert after properties/frontmatter (and after task card if present)
			// For "bottom" position, insert after the last actual content element.
			if (position === "top") {
				// Try to find task card widget first (should come before relationships)
				// RISK: Relies on task card widget class name
				const taskCardWidget = targetContainer.querySelector(
					".tasknotes-task-card-note-widget"
				);
				if (taskCardWidget) {
					// Insert after task card widget to maintain order
					insertAfterElement(taskCardWidget, widget);
				} else {
					insertAfterMetadataOrHeader(targetContainer, widget);
				}
			} else {
				insertRelationshipsWidgetAtBottom(targetContainer, widget);
				this.observeBottomContent(targetContainer);
				this.scheduleBottomOffsetRefresh();
			}
		} catch (error) {
			tasknotesLogger.error("[TaskNotes] Error injecting relationships widget:", {
				category: "internal",
				operation: "injecting-relationships-widget",
				error: error,
			});
			// Clean up on error
			this.removeWidget();
		}
	}
}

/**
 * Create the relationships decorations extension for live preview mode
 */
export function createRelationshipsDecorations(plugin: TaskNotesPlugin): Extension {
	return ViewPlugin.fromClass(
		class extends RelationshipsDecorationsPlugin {
			constructor(view: EditorView) {
				super(view, plugin);
			}

			destroy() {
				super.destroy();
			}
		}
	);
}

/**
 * Inject relationships widget into reading mode view
 */
async function injectReadingModeWidget(
	leaf: WorkspaceLeaf,
	plugin: TaskNotesPlugin,
	context?: ReadingModeInjectionContext
): Promise<void> {
	const view = leaf.view;
	if (!(view instanceof MarkdownView) || view.getMode() !== "preview") {
		return;
	}

	if (shouldSkipMarkdownWidgetLeaf(leaf)) {
		return;
	}

	const file = view.file;
	if (!file) {
		return;
	}

	// Show widget in task notes OR project notes.
	// Get the file's frontmatter to check if it's a task or project
	let isTaskNote = false;
	let isProjectNote = false;
	const metadata = plugin.app.metadataCache.getFileCache(file);
	if (!metadata?.frontmatter) {
		isProjectNote = isProjectNoteForRelationships(plugin, file, metadata);
	} else {
		// Check if this is a task note
		isTaskNote = plugin.cacheManager.isTaskFile(metadata.frontmatter);
		isProjectNote = isProjectNoteForRelationships(plugin, file, metadata);
	}

	const shouldShowRelationships =
		plugin.settings.showRelationships && (isTaskNote || isProjectNote);
	const shouldShowTimeEntries = plugin.settings.showTimeEntriesInNote && isTaskNote;

	if (!shouldShowRelationships && !shouldShowTimeEntries) {
		// Remove any existing widgets if conditions no longer met
		try {
			const previewView = view.previewMode;
			const containerEl = previewView.containerEl;
			containerEl.querySelectorAll(`.${CSS_RELATIONSHIPS_WIDGET}`).forEach((el) => {
				const holder = el as HTMLElementWithComponent;
				holder.component?.unload();
				el.remove();
			});
		} catch (error) {
			tasknotesLogger.debug(
				"[TaskNotes] Error cleaning up relationships widget in reading mode:",
				{
					category: "persistence",
					operation: "cleaning-up-relationships-widget-reading-mode",
					error: error,
				}
			);
		}
		return;
	}

	try {
		const previewView = view.previewMode;
		const containerEl = previewView.containerEl;
		const existing = containerEl.querySelector<HTMLElementWithComponent>(
			`.${CSS_RELATIONSHIPS_WIDGET}`
		);

		const position = shouldShowRelationships
			? plugin.settings.relationshipsPosition || "bottom"
			: "bottom";
		const notePath = file.path;

		const reusable = existing && refreshRelationshipsWidget(existing, plugin, notePath);
		const widget = reusable ? existing : await createRelationshipsWidget(plugin, notePath);
		if (context && !context.isCurrent()) {
			widget.component?.unload();
			widget.remove();
			return;
		}

		// Find the markdown-preview-sizer or markdown-preview-section
		// RISK: Relies on Obsidian's internal DOM structure
		const sizer = containerEl.querySelector<HTMLElement>(".markdown-preview-sizer");
		if (!sizer) {
			widget.component?.unload();
			widget.remove();
			tasknotesLogger.warn(
				"[TaskNotes] Could not find .markdown-preview-sizer for relationships in reading mode",
				{
					category: "stale-data",
					operation: "find-markdown-preview-sizer-relationships-reading-mode",
				}
			);
			return;
		}

		if (!reusable) {
			containerEl
				.querySelectorAll<HTMLElementWithComponent>(`.${CSS_RELATIONSHIPS_WIDGET}`)
				.forEach((old) => {
					old.component?.unload();
					old.remove();
				});
		}

		// Position the widget
		if (position === "top") {
			// Try to find task card widget first (should come before relationships)
			const taskCardWidget = sizer.querySelector(".tasknotes-task-card-note-widget");
			if (taskCardWidget) {
				// Insert after task card widget to maintain order
				insertAfterElement(taskCardWidget, widget);
			} else {
				insertAfterMetadataOrHeader(sizer, widget);
			}
		} else {
			insertRelationshipsWidgetAtBottom(sizer, widget);
		}
	} catch (error) {
		tasknotesLogger.error("[TaskNotes] Error injecting relationships widget in reading mode:", {
			category: "persistence",
			operation: "injecting-relationships-widget-reading-mode",
			error: error,
		});
	}
}

/**
 * Setup reading mode handlers for relationships widget
 * Returns cleanup function to remove handlers
 */
export function setupReadingModeHandlers(plugin: TaskNotesPlugin): () => void {
	// Track event refs by source for proper cleanup
	const workspaceRefs: EventRef[] = [];
	const metadataCacheRefs: EventRef[] = [];
	const dependencyCacheRefs: EventRef[] = [];
	const emitterRefs: EventRef[] = [];
	const scheduler = new ReadingModeInjectionScheduler();
	const scheduleInjection = (leaf: WorkspaceLeaf) => {
		scheduler.schedule(leaf, (context) => injectReadingModeWidget(leaf, plugin, context));
	};

	// Debounce to prevent excessive re-renders
	let debounceTimer: number | null = null;
	const debouncedRefresh = () => {
		if (debounceTimer) window.clearTimeout(debounceTimer);
		debounceTimer = window.setTimeout(() => {
			const leaves = plugin.app.workspace.getLeavesOfType("markdown");
			leaves.forEach((leaf) => {
				scheduleInjection(leaf);
			});
		}, 100);
	};

	// Inject widget when layout changes (file opened, switched, etc.)
	const layoutChangeRef = plugin.app.workspace.on("layout-change", debouncedRefresh);
	workspaceRefs.push(layoutChangeRef);

	// Inject widget when active leaf changes
	const activeLeafChangeRef = plugin.app.workspace.on("active-leaf-change", (leaf) => {
		if (leaf) {
			scheduleInjection(leaf);
		}
	});
	workspaceRefs.push(activeLeafChangeRef);

	// Inject widget when file is modified (metadata changes) - debounced per file
	const metadataDebounceTimers = new Map<string, number>();
	const metadataChangeRef = plugin.app.metadataCache.on("changed", (file) => {
		// Clear existing timer for this file
		const existingTimer = metadataDebounceTimers.get(file.path);
		if (existingTimer) window.clearTimeout(existingTimer);

		// Debounce per file to avoid freezing during typing
		const timer = window.setTimeout(() => {
			metadataDebounceTimers.delete(file.path);
			const leaves = plugin.app.workspace.getLeavesOfType("markdown");
			leaves.forEach((leaf) => {
				const view = leaf.view;
				if (view instanceof MarkdownView && view.file === file) {
					scheduleInjection(leaf);
				}
			});
		}, 500);
		metadataDebounceTimers.set(file.path, timer);
	});
	metadataCacheRefs.push(metadataChangeRef);

	const dependencyCacheChangeRef = plugin.dependencyCache?.on(
		EVENT_DEPENDENCY_CACHE_CHANGED,
		debouncedRefresh
	);
	if (dependencyCacheChangeRef) {
		dependencyCacheRefs.push(dependencyCacheChangeRef);
	}

	emitterRefs.push(
		plugin.emitter.on("settings-changed", debouncedRefresh),
		plugin.emitter.on(EVENT_TASK_UPDATED, debouncedRefresh),
		plugin.emitter.on(EVENT_TASK_DELETED, debouncedRefresh)
	);

	// Initial injection for any already-open reading views
	const leaves = plugin.app.workspace.getLeavesOfType("markdown");
	leaves.forEach((leaf) => {
		scheduleInjection(leaf);
	});

	// Return cleanup function
	return () => {
		if (debounceTimer) window.clearTimeout(debounceTimer);
		metadataDebounceTimers.forEach((timer) => window.clearTimeout(timer));
		metadataDebounceTimers.clear();

		// Clean up each type of event ref with the correct method
		workspaceRefs.forEach((ref) => plugin.app.workspace.offref(ref));
		metadataCacheRefs.forEach((ref) => plugin.app.metadataCache.offref(ref));
		dependencyCacheRefs.forEach((ref) => plugin.dependencyCache?.offref(ref));
		emitterRefs.forEach((ref) => plugin.emitter.offref(ref));
	};
}
