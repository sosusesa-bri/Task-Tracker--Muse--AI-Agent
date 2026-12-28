"use strict";

/*
 * Donezo — daily task tracker
 *
 * Architecture:
 * - A small in-memory state object is the single source of truth.
 * - LocalStorage is read once at startup, validated, and written after changes.
 * - User-provided text is only rendered with textContent / DOM node creation.
 * - Search, view, filters, and sorting share one predictable render pipeline.
 */

const STORAGE_KEYS = {
  tasks: "donezo.tasks.v1",
  tasksBackup: "donezo.tasks.v1.corrupt-backup",
  theme: "donezo.theme.v1",
};

const CATEGORIES = [
  "Personal",
  "Work",
  "Study",
  "Health",
  "Finance",
  "Shopping",
  "Entertainment",
  "Other"];
const PRIORITIES = ["low", "medium", "high"];
const PRIORITY_ORDER = { high: 0, medium: 1, low: 2 };
const TITLE_MAX_LENGTH = 120;
const DESCRIPTION_MAX_LENGTH = 1000;

const VIEW_COPY = {
  all: {
    title: "All Tasks",
    subtitle: "Everything on your plate, in one place.",
    emptyTitle: "No tasks yet",
    emptyText: "Add your first task and Donezo will keep it here for you.",
  },
  today: {
    title: "Today",
    subtitle: "Active tasks due today. Overdue tasks stay in All Tasks.",
    emptyTitle: "Nothing due today",
    emptyText: "Enjoy the clear runway, or add something for today.",
  },
  upcoming: {
    title: "Upcoming",
    subtitle: "Active tasks scheduled after today.",
    emptyTitle: "Nothing coming up",
    emptyText: "Tasks with a future due date will appear here.",
  },
  completed: {
    title: "Completed",
    subtitle: "Finished work, kept for reference.",
    emptyTitle: "Nothing completed yet",
    emptyText: "When you finish a task, it will be kept here.",
  },
};

const elements = {
  sidebar: document.querySelector("#sidebar"),
  sidebarScrim: document.querySelector("#sidebarScrim"),
  menuButton: document.querySelector("#menuButton"),
  sidebarClose: document.querySelector("#sidebarClose"),
  navItems: [...document.querySelectorAll("[data-view]")],
  navCounts: [...document.querySelectorAll("[data-count]")],
  progressPercent: document.querySelector("#progressPercent"),
  progressTrack: document.querySelector("#progressTrack"),
  progressFill: document.querySelector("#progressFill"),
  progressSummary: document.querySelector("#progressSummary"),
  activeCount: document.querySelector("#activeCount"),
  completedCount: document.querySelector("#completedCount"),
  themeToggle: document.querySelector("#themeToggle"),
  themeToggleLabel: document.querySelector("#themeToggleLabel"),
  themeMoonIcon: document.querySelector(".icon-moon"),
  themeSunIcon: document.querySelector(".icon-sun"),
  viewTitle: document.querySelector("#viewTitle"),
  viewSubtitle: document.querySelector("#viewSubtitle"),
  addTaskButton: document.querySelector("#addTaskButton"),
  storageBanner: document.querySelector("#storageBanner"),
  storageBannerText: document.querySelector("#storageBannerText"),
  storageBannerDismiss: document.querySelector("#storageBannerDismiss"),
  searchInput: document.querySelector("#searchInput"),
  categoryFilter: document.querySelector("#categoryFilter"),
  priorityFilter: document.querySelector("#priorityFilter"),
  statusFilter: document.querySelector("#statusFilter"),
  dateFilter: document.querySelector("#dateFilter"),
  customDateField: document.querySelector("#customDateField"),
  customDateInput: document.querySelector("#customDateInput"),
  sortSelect: document.querySelector("#sortSelect"),
  resetFiltersButton: document.querySelector("#resetFiltersButton"),
  filterGrid: document.querySelector(".filter-grid"),
  listSummary: document.querySelector("#listSummary"),
  taskList: document.querySelector("#taskList"),
  emptyState: document.querySelector("#emptyState"),
  emptyTitle: document.querySelector("#emptyTitle"),
  emptyText: document.querySelector("#emptyText"),
  emptyActionButton: document.querySelector("#emptyActionButton"),
  taskDialog: document.querySelector("#taskDialog"),
  taskForm: document.querySelector("#taskForm"),
  taskDialogTitle: document.querySelector("#taskDialogTitle"),
  taskDialogSubtitle: document.querySelector("#taskDialogSubtitle"),
  taskDialogClose: document.querySelector("#taskDialogClose"),
  taskFormError: document.querySelector("#taskFormError"),
  taskTitle: document.querySelector("#taskTitle"),
  taskDescription: document.querySelector("#taskDescription"),
  taskCategory: document.querySelector("#taskCategory"),
  taskDueDate: document.querySelector("#taskDueDate"),
  titleCount: document.querySelector("#titleCount"),
  descriptionCount: document.querySelector("#descriptionCount"),
  taskCancelButton: document.querySelector("#taskCancelButton"),
  taskSaveButton: document.querySelector("#taskSaveButton"),
  deleteDialog: document.querySelector("#deleteDialog"),
  deleteTaskName: document.querySelector("#deleteTaskName"),
  deleteDialogClose: document.querySelector("#deleteDialogClose"),
  deleteCancelButton: document.querySelector("#deleteCancelButton"),
  deleteConfirmButton: document.querySelector("#deleteConfirmButton"),
  toast: document.querySelector("#toast"),
  toastText: document.querySelector("#toastText"),
  toastClose: document.querySelector("#toastClose"),
};

const state = {
  tasks: [],
  view: "all",
  search: "",
  category: "all",
  priority: "all",
  status: "all",
  dateFilter: "all",
  customDate: "",
  sort: "due",
  editingTaskId: null,
  pendingDeleteTaskId: null,
  persistenceBlocked: false,
  storageNoticeShown: false,
};

let toastTimer = null;
let searchTimer = null;
let lastFocusedElement = null;

/* ------------------------------------------------------------------ */
/* Date helpers — all calculations use the user's local calendar day. */
/* ------------------------------------------------------------------ */

function pad2(value) {
  return String(value).padStart(2, "0");
}

function toDateKey(date) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

function todayKey() {
  return toDateKey(new Date());
}

function parseDateKey(value) {
  if (typeof value !== "string") return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day);

  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) {
    return null;
  }
  return date;
}

function isValidDateKey(value) {
  return parseDateKey(value) !== null;
}

function addDaysToKey(key, amount) {
  const date = parseDateKey(key);
  if (!date) return key;
  date.setDate(date.getDate() + amount);
  return toDateKey(date);
}

function formatDueDate(key) {
  const today = todayKey();
  if (key === today) return "Today";
  if (key === addDaysToKey(today, 1)) return "Tomorrow";
  if (key === addDaysToKey(today, -1)) return "Yesterday";

  const date = parseDateKey(key);
  if (!date) return key;
  const sameYear = date.getFullYear() === new Date().getFullYear();
  return new Intl.DateTimeFormat(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    ...(sameYear ? {} : { year: "numeric" }),
  }).format(date);
}

function formatCompletedDate(timestamp) {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    ...(date.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }),
  }).format(date);
}

function isOverdue(task, today = todayKey()) {
  return !task.completed && Boolean(task.dueDate) && task.dueDate < today;
}

/* ------------------------------------------------------------------ */
/* Storage                                                            */
/* ------------------------------------------------------------------ */

function createId() {
  if (window.crypto && typeof window.crypto.randomUUID === "function") {
    return window.crypto.randomUUID();
  }
  return `task-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function validTimestamp(value, fallback) {
  const timestamp = typeof value === "number" ? value : Date.parse(value);
  return Number.isFinite(timestamp) && timestamp > 0 ? timestamp : fallback;
}

function sanitizeTask(rawTask, index) {
  if (!rawTask || typeof rawTask !== "object" || Array.isArray(rawTask)) return null;

  const title = typeof rawTask.title === "string" ? rawTask.title.trim() : "";
  if (!title) return null;

  const now = Date.now();
  const createdAt = validTimestamp(rawTask.createdAt, now - index);
  const completed = rawTask.completed === true;

  return {
    id:
      typeof rawTask.id === "string" && rawTask.id.trim()
        ? rawTask.id
        : createId(),
    title: title.slice(0, TITLE_MAX_LENGTH),
    description:
      typeof rawTask.description === "string"
        ? rawTask.description.trim().slice(0, DESCRIPTION_MAX_LENGTH)
        : "",
    category: CATEGORIES.includes(rawTask.category) ? rawTask.category : "Other",
    priority: PRIORITIES.includes(rawTask.priority) ? rawTask.priority : "medium",
    dueDate: isValidDateKey(rawTask.dueDate) ? rawTask.dueDate : null,
    completed,
    createdAt,
    updatedAt: validTimestamp(rawTask.updatedAt, createdAt),
    completedAt: completed ? validTimestamp(rawTask.completedAt, createdAt) : null,
  };
}

function showStorageBanner(message) {
  elements.storageBannerText.textContent = message;
  elements.storageBanner.hidden = false;
  state.storageNoticeShown = true;
}

function preserveCorruptData(rawValue) {
  try {
    const existingBackup = window.localStorage.getItem(STORAGE_KEYS.tasksBackup);
    if (existingBackup === null) {
      window.localStorage.setItem(STORAGE_KEYS.tasksBackup, rawValue);
    }
    return true;
  } catch (error) {
    return false;
  }
}

function loadTasks() {
  let rawValue = null;

  try {
    rawValue = window.localStorage.getItem(STORAGE_KEYS.tasks);
  } catch (error) {
    state.persistenceBlocked = true;
    showStorageBanner(
      "Browser storage is unavailable, so changes in this session will not be saved after you reload.",
    );
    return [];
  }

  if (rawValue === null || rawValue === "") return [];

  try {
    const parsed = JSON.parse(rawValue);
    if (!Array.isArray(parsed)) {
      throw new Error("Stored task data is not a list.");
    }

    const seenIds = new Set();
    const tasks = [];
    parsed.forEach((rawTask, index) => {
      const task = sanitizeTask(rawTask, index);
      if (!task) return;
      if (seenIds.has(task.id)) task.id = createId();
      seenIds.add(task.id);
      tasks.push(task);
    });

    if (tasks.length !== parsed.length) {
      showStorageBanner(
        "Some saved tasks had invalid data and were skipped. Your valid tasks were loaded normally.",
      );
    }
    return tasks;
  } catch (error) {
    const preserved = preserveCorruptData(rawValue);
    if (preserved) {
      showStorageBanner(
        "Your saved task data could not be read. The original data was preserved in this browser, and Donezo started with an empty list.",
      );
    } else {
      state.persistenceBlocked = true;
      showStorageBanner(
        "Your saved task data could not be read or preserved safely. Donezo will not overwrite it, so changes in this session will not be saved.",
      );
    }
    return [];
  }
}

function saveTasks() {
  if (state.persistenceBlocked) return false;

  try {
    window.localStorage.setItem(STORAGE_KEYS.tasks, JSON.stringify(state.tasks));
    return true;
  } catch (error) {
    const isQuotaError =
      error &&
      (error.name === "QuotaExceededError" ||
        error.name === "NS_ERROR_DOM_QUOTA_REACHED" ||
        error.code === 22 ||
        error.code === 1014);

    showStorageBanner(
      isQuotaError
        ? "Browser storage is full, so the latest change could not be saved. Delete some tasks or free browser storage, then try again."
        : "The latest change could not be saved to browser storage. It will remain visible until you reload.",
    );
    return false;
  }
}

function loadTheme() {
  const current = document.documentElement.dataset.theme;
  applyTheme(current === "dark" ? "dark" : "light", { persist: false });
}

function applyTheme(theme, options = {}) {
  const normalized = theme === "dark" ? "dark" : "light";
  document.documentElement.dataset.theme = normalized;

  const isDark = normalized === "dark";
  elements.themeToggle.setAttribute("aria-pressed", String(isDark));
  elements.themeToggleLabel.textContent = isDark ? "Light mode" : "Dark mode";
  // SVG elements do not reflect the `hidden` IDL property, so toggle the attribute.
  elements.themeMoonIcon.toggleAttribute("hidden", isDark);
  elements.themeSunIcon.toggleAttribute("hidden", !isDark);

  const themeColor = document.querySelector('meta[name="theme-color"]');
  if (themeColor) themeColor.setAttribute("content", isDark ? "#09090b" : "#fafafa");

  if (options.persist !== false) {
    try {
      window.localStorage.setItem(STORAGE_KEYS.theme, normalized);
    } catch (error) {
      showToast("Theme changed, but it could not be saved in this browser.");
    }
  }
}

/* ------------------------------------------------------------------ */
/* Filtering, sorting, and counts                                     */
/* ------------------------------------------------------------------ */

function matchesView(task, today) {
  switch (state.view) {
    case "today":
      return !task.completed && task.dueDate === today;
    case "upcoming":
      return !task.completed && Boolean(task.dueDate) && task.dueDate > today;
    case "completed":
      return task.completed;
    case "all":
    default:
      return true;
  }
}

function matchesDateFilter(task, today) {
  switch (state.dateFilter) {
    case "today":
      return task.dueDate === today;
    case "tomorrow":
      return task.dueDate === addDaysToKey(today, 1);
    case "week": {
      if (!task.dueDate) return false;
      const weekEnd = addDaysToKey(today, 6);
      return task.dueDate >= today && task.dueDate <= weekEnd;
    }
    case "overdue":
      return isOverdue(task, today);
    case "nodate":
      return !task.dueDate;
    case "custom":
      return Boolean(state.customDate) && task.dueDate === state.customDate;
    case "all":
    default:
      return true;
  }
}

function getVisibleTasks() {
  const today = todayKey();
  const query = state.search.trim().toLocaleLowerCase();

  const visible = state.tasks.filter((task) => {
    if (!matchesView(task, today)) return false;
    if (state.category !== "all" && task.category !== state.category) return false;
    if (state.priority !== "all" && task.priority !== state.priority) return false;
    if (state.status === "active" && task.completed) return false;
    if (state.status === "completed" && !task.completed) return false;
    if (!matchesDateFilter(task, today)) return false;

    if (query) {
      const haystack = `${task.title}\n${task.description}\n${task.category}`.toLocaleLowerCase();
      if (!haystack.includes(query)) return false;
    }
    return true;
  });

  return visible.sort(compareTasks);
}

function compareDueDates(a, b) {
  if (a.dueDate && b.dueDate) return a.dueDate.localeCompare(b.dueDate);
  if (a.dueDate) return -1;
  if (b.dueDate) return 1;
  return 0;
}

function compareTasks(a, b) {
  if (state.sort === "priority") {
    const byPriority = PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority];
    if (byPriority !== 0) return byPriority;
    const byDueDate = compareDueDates(a, b);
    if (byDueDate !== 0) return byDueDate;
  } else if (state.sort === "created") {
    if (b.createdAt !== a.createdAt) return b.createdAt - a.createdAt;
  } else if (state.sort === "oldest") {
    if (a.createdAt !== b.createdAt) return a.createdAt - b.createdAt;
  } else if (state.sort === "az") {
  return a.title.localeCompare(b.title, "en", {
    sensitivity: "base",
    numeric: true
  });
  } else if (state.sort === "za") {
  return b.title.localeCompare(a.title, "en", {
    sensitivity: "base",
    numeric: true
  });
  } else {
    const byDueDate = compareDueDates(a, b);
    if (byDueDate !== 0) return byDueDate;
    const byPriority = PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority];
    if (byPriority !== 0) return byPriority;
  }

  if (a.completed !== b.completed) return a.completed ? 1 : -1;
  return b.createdAt - a.createdAt;
}

function getCounts() {
  const today = todayKey();
  return {
    all: state.tasks.length,
    today: state.tasks.filter((task) => !task.completed && task.dueDate === today).length,
    upcoming: state.tasks.filter(
      (task) => !task.completed && task.dueDate && task.dueDate > today,
    ).length,
    completed: state.tasks.filter((task) => task.completed).length,
    active: state.tasks.filter((task) => !task.completed).length,
    overdue: state.tasks.filter((task) => isOverdue(task, today)).length,
  };
}

function hasActiveFilters() {
  return Boolean(
    state.search.trim() ||
      state.category !== "all" ||
      state.priority !== "all" ||
      state.status !== "all" ||
      state.dateFilter !== "all" ||
      state.sort !== "due",
  );
}

/* ------------------------------------------------------------------ */
/* Rendering                                                          */
/* ------------------------------------------------------------------ */

const SVG_NAMESPACE = "http://www.w3.org/2000/svg";

function createIcon(paths) {
  const svg = document.createElementNS(SVG_NAMESPACE, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");

  paths.forEach((pathData) => {
    const path = document.createElementNS(SVG_NAMESPACE, "path");
    path.setAttribute("d", pathData);
    svg.append(path);
  });
  return svg;
}

function createTaskElement(task) {
  const today = todayKey();
  const overdue = isOverdue(task, today);

  const item = document.createElement("li");
  item.className = "task-item";
  if (task.completed) item.classList.add("is-completed");
  if (overdue) item.classList.add("is-overdue");
  item.dataset.taskId = task.id;

  const checkLabel = document.createElement("label");
  checkLabel.className = "task-check";

  const checkbox = document.createElement("input");
  checkbox.type = "checkbox";
  checkbox.checked = task.completed;
  checkbox.dataset.action = "toggle";
  checkbox.setAttribute(
    "aria-label",
    task.completed
      ? `Mark "${task.title}" as active`
      : `Mark "${task.title}" as completed`,
  );

  const checkBox = document.createElement("span");
  checkBox.className = "check-box";
  checkBox.setAttribute("aria-hidden", "true");
  checkBox.append(createIcon(["M20 6 9 17l-5-5"]));
  checkLabel.append(checkbox, checkBox);

  const main = document.createElement("div");
  main.className = "task-main";

  const titleRow = document.createElement("div");
  titleRow.className = "task-title-row";

  const title = document.createElement("h2");
  title.className = "task-title";
  title.textContent = task.title;

  const priorityBadge = document.createElement("span");
  priorityBadge.className = `priority-badge priority-badge-${task.priority}`;
  const priorityDot = document.createElement("span");
  priorityDot.className = `priority-dot priority-dot-${task.priority}`;
  priorityDot.setAttribute("aria-hidden", "true");
  const priorityText = document.createElement("span");
  priorityText.textContent =
    task.priority.charAt(0).toUpperCase() + task.priority.slice(1);
  priorityBadge.append(priorityDot, priorityText);
  priorityBadge.setAttribute("aria-label", `${priorityText.textContent} priority`);

  titleRow.append(title, priorityBadge);
  main.append(titleRow);

  if (task.description) {
    const description = document.createElement("p");
    description.className = "task-description";
    description.textContent = task.description;
    main.append(description);
  }

  const meta = document.createElement("div");
  meta.className = "task-meta";

  const category = document.createElement("span");
  category.className = "meta-item";
  const categoryDot = document.createElement("span");
  categoryDot.className = `category-dot category-${task.category.toLowerCase()}`;
  categoryDot.setAttribute("aria-hidden", "true");
  const categoryText = document.createElement("span");
  categoryText.textContent = task.category;
  category.append(categoryDot, categoryText);
  meta.append(category);

  if (task.dueDate) {
    const due = document.createElement("span");
    due.className = "meta-item due-date";
    if (overdue) due.classList.add("is-overdue");
    if (!task.completed && task.dueDate === today) due.classList.add("is-today");
    due.append(
      createIcon([
        "M8 2v4M16 2v4",
        "M3 8h18",
        "M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z",
      ]),
    );
    const dueText = document.createElement("span");
    dueText.textContent = formatDueDate(task.dueDate);
    due.append(dueText);
    meta.append(due);
  }

  if (overdue) {
    const overdueBadge = document.createElement("span");
    overdueBadge.className = "overdue-badge";
    overdueBadge.textContent = "Overdue";
    meta.append(overdueBadge);
  }

  if (task.completed && task.completedAt) {
    const completed = document.createElement("span");
    completed.className = "meta-item";
    completed.textContent = `Completed ${formatCompletedDate(task.completedAt)}`;
    meta.append(completed);
  }

  main.append(meta);

  const actions = document.createElement("div");
  actions.className = "task-actions";

  const editButton = document.createElement("button");
  editButton.type = "button";
  editButton.className = "icon-button";
  editButton.dataset.action = "edit";
  editButton.setAttribute("aria-label", `Edit "${task.title}"`);
  editButton.title = "Edit task";
  editButton.append(
    createIcon([
      "M17 3a2.8 2.8 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z",
      "m15 5 4 4",
    ]),
  );

  const deleteButton = document.createElement("button");
  deleteButton.type = "button";
  deleteButton.className = "icon-button delete-button";
  deleteButton.dataset.action = "delete";
  deleteButton.setAttribute("aria-label", `Delete "${task.title}"`);
  deleteButton.title = "Delete task";
  deleteButton.append(
    createIcon([
      "M3 6h18",
      "M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2",
      "M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6",
      "M10 11v6M14 11v6",
    ]),
  );

  actions.append(editButton, deleteButton);
  item.append(checkLabel, main, actions);
  return item;
}

function renderCountsAndProgress(counts) {
  elements.navCounts.forEach((countElement) => {
    const key = countElement.dataset.count;
    countElement.textContent = String(counts[key] ?? 0);
  });

  elements.activeCount.textContent = String(counts.active);
  elements.completedCount.textContent = String(counts.completed);

  const percent =
    counts.all === 0 ? 0 : Math.round((counts.completed / counts.all) * 100);
  elements.progressPercent.textContent = `${percent}%`;
  elements.progressFill.style.width = `${percent}%`;
  elements.progressTrack.setAttribute("aria-valuenow", String(percent));
  elements.progressSummary.textContent =
    counts.all === 0
      ? "No tasks yet"
      : `${counts.completed} of ${counts.all} ${counts.all === 1 ? "task" : "tasks"} completed`;
}

function renderViewHeading() {
  const copy = VIEW_COPY[state.view];
  elements.viewTitle.textContent = copy.title;
  elements.viewSubtitle.textContent = copy.subtitle;

  elements.navItems.forEach((item) => {
    const isActive = item.dataset.view === state.view;
    item.classList.toggle("is-active", isActive);
    if (isActive) {
      item.setAttribute("aria-current", "page");
    } else {
      item.removeAttribute("aria-current");
    }
  });
}

function renderEmptyState(visibleCount) {
  const showEmpty = visibleCount === 0;
  elements.emptyState.hidden = !showEmpty;
  elements.taskList.hidden = showEmpty;
  if (!showEmpty) return;

  if (hasActiveFilters()) {
    elements.emptyTitle.textContent = "No matching tasks";
    elements.emptyText.textContent =
      "Try a different search, or clear the filters to see everything in this view.";
    elements.emptyActionButton.textContent = "Clear Filters";
    elements.emptyActionButton.dataset.emptyAction = "reset";
    return;
  }

  const copy = VIEW_COPY[state.view];
  elements.emptyTitle.textContent = copy.emptyTitle;
  elements.emptyText.textContent = copy.emptyText;
  elements.emptyActionButton.textContent = "Add Task";
  elements.emptyActionButton.dataset.emptyAction = "add";
}

function renderListSummary(visibleTasks, counts) {
  if (visibleTasks.length === 0) {
    elements.listSummary.textContent = hasActiveFilters()
      ? "No tasks match the current filters"
      : "No tasks in this view";
    return;
  }

  const visibleOverdue = visibleTasks.filter((task) => isOverdue(task)).length;
  const taskWord = visibleTasks.length === 1 ? "task" : "tasks";
  let summary = `Showing ${visibleTasks.length} ${taskWord}`;
  if (hasActiveFilters()) summary += " with current filters";
  if (visibleOverdue > 0) {
    summary += ` · ${visibleOverdue} overdue`;
  } else if (state.view === "all" && counts.overdue > 0) {
    summary += ` · ${counts.overdue} overdue`;
  }
  elements.listSummary.textContent = summary;
}

function render() {
  const counts = getCounts();
  const visibleTasks = getVisibleTasks();

  renderViewHeading();
  renderCountsAndProgress(counts);
  renderListSummary(visibleTasks, counts);
  elements.resetFiltersButton.disabled = !hasActiveFilters();

  const fragment = document.createDocumentFragment();
  visibleTasks.forEach((task) => fragment.append(createTaskElement(task)));
  elements.taskList.replaceChildren(fragment);
  renderEmptyState(visibleTasks.length);
}

/* ------------------------------------------------------------------ */
/* Toast                                                              */
/* ------------------------------------------------------------------ */

function showToast(message) {
  window.clearTimeout(toastTimer);
  elements.toastText.textContent = message;
  elements.toast.hidden = false;
  toastTimer = window.setTimeout(hideToast, 3600);
}

function hideToast() {
  window.clearTimeout(toastTimer);
  elements.toast.hidden = true;
}

/* ------------------------------------------------------------------ */
/* Task form and dialogs                                              */
/* ------------------------------------------------------------------ */

function rememberFocus() {
  lastFocusedElement =
    document.activeElement instanceof HTMLElement ? document.activeElement : null;
}

function restoreFocus() {
  if (lastFocusedElement && document.contains(lastFocusedElement)) {
    lastFocusedElement.focus();
  }
  lastFocusedElement = null;
}

function updateCharacterCounts() {
  elements.titleCount.textContent = `${elements.taskTitle.value.length} / ${TITLE_MAX_LENGTH}`;
  elements.descriptionCount.textContent =
    `${elements.taskDescription.value.length} / ${DESCRIPTION_MAX_LENGTH}`;
}

function clearFormError() {
  elements.taskFormError.hidden = true;
  elements.taskFormError.textContent = "";
  elements.taskTitle.removeAttribute("aria-invalid");
  elements.taskDescription.removeAttribute("aria-invalid");
  elements.taskDueDate.removeAttribute("aria-invalid");
}

function showFormError(message, field) {
  elements.taskFormError.textContent = message;
  elements.taskFormError.hidden = false;
  if (field) {
    field.setAttribute("aria-invalid", "true");
    field.focus();
  }
}

function setPriorityValue(priority) {
  const radio = elements.taskForm.querySelector(
    `input[name="priority"][value="${priority}"]`,
  );
  if (radio) radio.checked = true;
}

function getPriorityValue() {
  const checked = elements.taskForm.querySelector(
    'input[name="priority"]:checked',
  );
  return checked && PRIORITIES.includes(checked.value) ? checked.value : "medium";
}

function openTaskDialog(task = null) {
  rememberFocus();
  clearFormError();
  state.editingTaskId = task ? task.id : null;

  elements.taskDialogTitle.textContent = task ? "Edit Task" : "Add Task";
  elements.taskDialogSubtitle.textContent = task
    ? "Update the details and save your changes."
    : "Capture it now, decide the details as you go.";
  elements.taskSaveButton.textContent = task ? "Save Changes" : "Add Task";

  elements.taskTitle.value = task ? task.title : "";
  elements.taskDescription.value = task ? task.description : "";
  elements.taskCategory.value = task ? task.category : "Personal";
  elements.taskDueDate.value = task && task.dueDate ? task.dueDate : "";
  setPriorityValue(task ? task.priority : "medium");
  updateCharacterCounts();

  if (!elements.taskDialog.open) elements.taskDialog.showModal();
  window.requestAnimationFrame(() => {
    elements.taskTitle.focus();
    elements.taskTitle.select();
  });
}

function closeTaskDialog() {
  if (elements.taskDialog.open) elements.taskDialog.close();
}

function handleTaskSubmit(event) {
  event.preventDefault();
  clearFormError();

  const title = elements.taskTitle.value.trim();
  const description = elements.taskDescription.value.trim();
  const category = elements.taskCategory.value;
  const dueDate = elements.taskDueDate.value;
  const priority = getPriorityValue();

  if (!title) {
    showFormError("Please enter a task title.", elements.taskTitle);
    return;
  }
  if (title.length > TITLE_MAX_LENGTH) {
    showFormError(
      `Task titles can be up to ${TITLE_MAX_LENGTH} characters.`,
      elements.taskTitle,
    );
    return;
  }
  if (description.length > DESCRIPTION_MAX_LENGTH) {
    showFormError(
      `Descriptions can be up to ${DESCRIPTION_MAX_LENGTH.toLocaleString()} characters.`,
      elements.taskDescription,
    );
    return;
  }
  if (!CATEGORIES.includes(category)) {
    showFormError("Please choose a valid category.", elements.taskCategory);
    return;
  }
  if (dueDate && !isValidDateKey(dueDate)) {
    showFormError("Please choose a valid due date.", elements.taskDueDate);
    return;
  }

  const now = Date.now();

  if (state.editingTaskId) {
    const task = state.tasks.find((item) => item.id === state.editingTaskId);
    if (!task) {
      showFormError("This task no longer exists. Close the form and try again.");
      return;
    }
    task.title = title;
    task.description = description;
    task.category = category;
    task.priority = priority;
    task.dueDate = dueDate || null;
    task.updatedAt = now;
    saveTasks();
    closeTaskDialog();
    render();
    showToast("Task updated.");
    return;
  }

  state.tasks.unshift({
    id: createId(),
    title,
    description,
    category,
    priority,
    dueDate: dueDate || null,
    completed: false,
    createdAt: now,
    updatedAt: now,
    completedAt: null,
  });
  saveTasks();
  closeTaskDialog();
  render();
  showToast("Task added.");
}

function openDeleteDialog(task) {
  rememberFocus();
  state.pendingDeleteTaskId = task.id;
  elements.deleteTaskName.textContent = task.title;
  if (!elements.deleteDialog.open) elements.deleteDialog.showModal();
  window.requestAnimationFrame(() => elements.deleteCancelButton.focus());
}

function closeDeleteDialog() {
  if (elements.deleteDialog.open) elements.deleteDialog.close();
}

function confirmDelete() {
  const task = state.tasks.find((item) => item.id === state.pendingDeleteTaskId);
  if (!task) {
    closeDeleteDialog();
    return;
  }
  state.tasks = state.tasks.filter((item) => item.id !== task.id);
  state.pendingDeleteTaskId = null;
  saveTasks();
  closeDeleteDialog();
  render();
  showToast("Task deleted.");
}

function toggleTask(task, completed) {
  task.completed = completed;
  task.completedAt = completed ? Date.now() : null;
  task.updatedAt = Date.now();
  saveTasks();
  render();
  showToast(completed ? "Task completed. Nice work." : "Task moved back to active.");
}

/* ------------------------------------------------------------------ */
/* Filters and navigation                                             */
/* ------------------------------------------------------------------ */

function resetFilters() {
  state.search = "";
  state.category = "all";
  state.priority = "all";
  state.status = "all";
  state.dateFilter = "all";
  state.customDate = "";
  state.sort = "due";

  elements.searchInput.value = "";
  elements.categoryFilter.value = "all";
  elements.priorityFilter.value = "all";
  elements.statusFilter.value = "all";
  elements.dateFilter.value = "all";
  elements.customDateInput.value = "";
  elements.customDateField.hidden = true;
  elements.filterGrid.classList.remove("has-custom-date");
  elements.sortSelect.value = "due";
  render();
}

function setView(view) {
  if (!Object.hasOwn(VIEW_COPY, view)) return;
  state.view = view;
  render();
  closeSidebar();
}

function openSidebar() {
  elements.sidebar.classList.add("is-open");
  elements.sidebarScrim.hidden = false;
  elements.menuButton.setAttribute("aria-expanded", "true");
  elements.sidebarClose.focus();
}

function closeSidebar() {
  const wasOpen = elements.sidebar.classList.contains("is-open");
  elements.sidebar.classList.remove("is-open");
  elements.sidebarScrim.hidden = true;
  elements.menuButton.setAttribute("aria-expanded", "false");
  if (wasOpen && window.innerWidth <= 860) elements.menuButton.focus();
}

function isTypingTarget(target) {
  return (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement ||
    target?.isContentEditable
  );
}

/* ------------------------------------------------------------------ */
/* Event wiring                                                       */
/* ------------------------------------------------------------------ */

function bindEvents() {
  elements.navItems.forEach((item) => {
    item.addEventListener("click", () => setView(item.dataset.view));
  });

  elements.addTaskButton.addEventListener("click", () => openTaskDialog());
  elements.emptyActionButton.addEventListener("click", () => {
    if (elements.emptyActionButton.dataset.emptyAction === "reset") {
      resetFilters();
      elements.searchInput.focus();
    } else {
      openTaskDialog();
    }
  });

  elements.menuButton.addEventListener("click", openSidebar);
  elements.sidebarClose.addEventListener("click", closeSidebar);
  elements.sidebarScrim.addEventListener("click", closeSidebar);

  elements.themeToggle.addEventListener("click", () => {
    const nextTheme =
      document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    applyTheme(nextTheme);
  });

  elements.storageBannerDismiss.addEventListener("click", () => {
    elements.storageBanner.hidden = true;
  });

  elements.searchInput.addEventListener("input", () => {
    window.clearTimeout(searchTimer);
    searchTimer = window.setTimeout(() => {
      state.search = elements.searchInput.value;
      render();
    }, 90);
  });

  elements.categoryFilter.addEventListener("change", () => {
    state.category = elements.categoryFilter.value;
    render();
  });

  elements.priorityFilter.addEventListener("change", () => {
    state.priority = elements.priorityFilter.value;
    render();
  });

  elements.statusFilter.addEventListener("change", () => {
    state.status = elements.statusFilter.value;
    render();
  });

  elements.dateFilter.addEventListener("change", () => {
    state.dateFilter = elements.dateFilter.value;
    const isCustom = state.dateFilter === "custom";
    elements.customDateField.hidden = !isCustom;
    elements.filterGrid.classList.toggle("has-custom-date", isCustom);

    if (isCustom && !elements.customDateInput.value) {
      elements.customDateInput.value = todayKey();
      state.customDate = elements.customDateInput.value;
      elements.customDateInput.focus();
    }
    render();
  });

  elements.customDateInput.addEventListener("change", () => {
    state.customDate = elements.customDateInput.value;
    render();
  });

  elements.sortSelect.addEventListener("change", () => {
    state.sort = elements.sortSelect.value;
    render();
  });

  elements.resetFiltersButton.addEventListener("click", resetFilters);

  elements.taskList.addEventListener("click", (event) => {
    const actionElement = event.target.closest("[data-action]");
    if (!actionElement) return;
    const item = event.target.closest("[data-task-id]");
    if (!item) return;
    const task = state.tasks.find((candidate) => candidate.id === item.dataset.taskId);
    if (!task) return;

    if (actionElement.dataset.action === "edit") openTaskDialog(task);
    if (actionElement.dataset.action === "delete") openDeleteDialog(task);
  });

  elements.taskList.addEventListener("change", (event) => {
    const checkbox = event.target.closest('[data-action="toggle"]');
    if (!checkbox) return;
    const item = event.target.closest("[data-task-id]");
    if (!item) return;
    const task = state.tasks.find((candidate) => candidate.id === item.dataset.taskId);
    if (task) toggleTask(task, checkbox.checked);
  });

  elements.taskForm.addEventListener("submit", handleTaskSubmit);
  elements.taskTitle.addEventListener("input", updateCharacterCounts);
  elements.taskDescription.addEventListener("input", updateCharacterCounts);
  elements.taskDialogClose.addEventListener("click", closeTaskDialog);
  elements.taskCancelButton.addEventListener("click", closeTaskDialog);
  elements.taskDialog.addEventListener("close", () => {
    state.editingTaskId = null;
    restoreFocus();
  });

  elements.deleteDialogClose.addEventListener("click", closeDeleteDialog);
  elements.deleteCancelButton.addEventListener("click", closeDeleteDialog);
  elements.deleteConfirmButton.addEventListener("click", confirmDelete);
  elements.deleteDialog.addEventListener("close", () => {
    state.pendingDeleteTaskId = null;
    restoreFocus();
  });

  elements.toastClose.addEventListener("click", hideToast);

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && elements.sidebar.classList.contains("is-open")) {
      closeSidebar();
      return;
    }

    if (elements.taskDialog.open || elements.deleteDialog.open) return;
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (isTypingTarget(event.target)) return;

    if (event.key === "/") {
      event.preventDefault();
      elements.searchInput.focus();
      elements.searchInput.select();
    } else if (event.key.toLowerCase() === "n") {
      event.preventDefault();
      openTaskDialog();
    }
  });

  window.addEventListener("resize", () => {
    if (window.innerWidth > 860) closeSidebar();
  });
}

/* ------------------------------------------------------------------ */
/* Startup                                                            */
/* ------------------------------------------------------------------ */

function init() {
  loadTheme();
  state.tasks = loadTasks();
  bindEvents();
  render();
}

init();
