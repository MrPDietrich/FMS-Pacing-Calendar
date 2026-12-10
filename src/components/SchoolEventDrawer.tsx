import {
  ArrowLeft,
  CalendarDays,
  CalendarRange,
  Check,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Link2,
  MapPin,
  Plus,
  Repeat,
  RotateCcw,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { SchoolEventInput } from '../services/pacingService';
import {
  DEFAULT_SCHOOL_CALENDAR_TAGS,
  VALIDATION_LIMITS,
  type LessonLink,
  type SchoolEventDoc,
  type SchoolYearConfigDoc,
} from '../types/pacing';
import {
  SCHOOL_EVENT_WEEKDAY_OPTIONS,
  analyzeSchoolEventSchedule,
  formatLongDate,
  formatShortDate,
  formatWeekdayListShort,
  generateRepeatingSchoolDates,
  getDatesInRange,
  getSchoolEventTagTheme,
  getSchoolYearInstructionalBounds,
  isValidHttpUrl,
  sanitizeLessonLinks,
} from '../utils/calendarUtils';
import { RangeDateCalendarPicker } from './RangeDateCalendarPicker';

function getDayOfWeekFromIso(iso: string): number {
  const [y, m, d] = iso.split('-').map(Number);
  if (!y || !m || !d) return 1;
  return new Date(y, m - 1, d).getDay();
}

interface SchoolEventDrawerProps {
  open: boolean;
  dateStr: string | null;
  initialEventId?: string | null;
  initialCreateNew?: boolean;
  initialCopySourceEvent?: SchoolEventDoc | null;
  yearConfig: SchoolYearConfigDoc;
  schoolEvents: SchoolEventDoc[];
  availableTags: string[];
  canEdit: boolean;
  onClose: () => void;
  onCreateEvent: (input: Omit<SchoolEventInput, 'schoolYear'>) => Promise<string>;
  onUpdateEvent: (
    eventId: string,
    input: Omit<SchoolEventInput, 'schoolYear'>
  ) => Promise<void>;
  onDeleteEvent: (eventId: string) => Promise<void>;
  onUpdateTags: (nextTags: string[]) => Promise<void>;
  onJumpToDate?: (dateStr: string) => void;
}

export function SchoolEventDrawer({
  open,
  dateStr,
  initialEventId = null,
  initialCreateNew = false,
  initialCopySourceEvent = null,
  yearConfig,
  schoolEvents,
  availableTags,
  canEdit,
  onClose,
  onCreateEvent,
  onUpdateEvent,
  onDeleteEvent,
  onUpdateTags,
  onJumpToDate,
}: SchoolEventDrawerProps) {
  const bounds = useMemo(() => getSchoolYearInstructionalBounds(yearConfig), [yearConfig]);
  const nonStudentMap = useMemo(() => {
    const map = new Map<string, (typeof yearConfig.nonStudentDays)[number]>();
    for (const d of yearConfig.nonStudentDays) map.set(d.date, d);
    return map;
  }, [yearConfig.nonStudentDays]);
  const nonStudentDateSet = useMemo(
    () => new Set(yearConfig.nonStudentDays.map((d) => d.date)),
    [yearConfig.nonStudentDays]
  );

  const dayEvents = useMemo(() => {
    if (!dateStr) return [];
    return schoolEvents
      .filter((ev) => (ev.dates || []).includes(dateStr))
      .sort((a, b) => a.startDate.localeCompare(b.startDate) || a.title.localeCompare(b.title));
  }, [schoolEvents, dateStr]);

  const [viewMode, setViewMode] = useState<'list' | 'form'>('list');
  const [selectedEventId, setSelectedEventId] = useState<string | null>(null);

  // Draft fields
  const [title, setTitle] = useState('');
  const [location, setLocation] = useState('');
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [notes, setNotes] = useState('');
  const [links, setLinks] = useState<LessonLink[]>([]);
  const [newLinkLabel, setNewLinkLabel] = useState('');
  const [newLinkUrl, setNewLinkUrl] = useState('');
  const [linkError, setLinkError] = useState<string | null>(null);

  // Tag management inside drawer
  const [newTagInput, setNewTagInput] = useState('');
  const [tagSaving, setTagSaving] = useState(false);
  const [tagError, setTagError] = useState<string | null>(null);

  // Date / Multi-day range / Repeat state
  const [dateMode, setDateMode] = useState<'single' | 'range' | 'repeat'>('single');
  const [singleDate, setSingleDate] = useState('');
  const [rangeStartDate, setRangeStartDate] = useState('');
  const [rangeEndDate, setRangeEndDate] = useState('');
  const [selectStep, setSelectStep] = useState<'start' | 'end'>('end');
  const [pickerMonthKey, setPickerMonthKey] = useState(yearConfig.startMonth);
  const [skipNonStudentDays, setSkipNonStudentDays] = useState(true);
  const [includeWeekendsInRange, setIncludeWeekendsInRange] = useState(false);

  // Repeat controls
  const [repeatIntervalWeeks, setRepeatIntervalWeeks] = useState<1 | 2>(1);
  const [repeatWeekdays, setRepeatWeekdays] = useState<number[]>([1]);
  const [repeatWindow, setRepeatWindow] = useState<'full-year' | 'from-date' | 'custom'>('full-year');
  const [repeatStartDate, setRepeatStartDate] = useState('');
  const [repeatEndDate, setRepeatEndDate] = useState('');
  const [repeatAnchorDate, setRepeatAnchorDate] = useState('');

  // Individual date exclusions & edit preservation
  const [preservedDates, setPreservedDates] = useState<string[] | null>(null);
  const [excludedDates, setExcludedDates] = useState<string[]>([]);
  const [datesReviewExpanded, setDatesReviewExpanded] = useState(false);

  // Save / Delete state
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const editingEvent = useMemo(
    () => (selectedEventId ? schoolEvents.find((e) => e.id === selectedEventId) || null : null),
    [selectedEventId, schoolEvents]
  );

  const loadDraftFromEvent = (ev: SchoolEventDoc | null, fallbackDate: string) => {
    setErrorMsg(null);
    setLinkError(null);
    setConfirmDeleteOpen(false);
    setNewLinkLabel('');
    setNewLinkUrl('');
    setTagError(null);
    setDatesReviewExpanded(false);

    const clampedFallback =
      fallbackDate < bounds.minDate
        ? bounds.minDate
        : fallbackDate > bounds.maxDate
        ? bounds.maxDate
        : fallbackDate;
    const fallbackDow = getDayOfWeekFromIso(clampedFallback);

    if (!ev) {
      setTitle('');
      setLocation('');
      setSelectedTags([]);
      setNotes('');
      setLinks([]);
      setDateMode('single');
      setSingleDate(clampedFallback);
      setRangeStartDate(clampedFallback);
      setRangeEndDate(clampedFallback);
      setSelectStep('end');
      setPickerMonthKey(clampedFallback.slice(0, 7) || yearConfig.startMonth);
      setSkipNonStudentDays(true);
      setIncludeWeekendsInRange(false);
      setRepeatIntervalWeeks(1);
      setRepeatWeekdays([fallbackDow]);
      setRepeatWindow('full-year');
      setRepeatStartDate(bounds.schoolStart);
      setRepeatEndDate(bounds.schoolEnd);
      setRepeatAnchorDate(clampedFallback);
      setPreservedDates(null);
      setExcludedDates([]);
      return;
    }

    setTitle(ev.title || '');
    setLocation(ev.location || '');
    setSelectedTags(Array.isArray(ev.tags) ? [...ev.tags] : []);
    setNotes(ev.notes || '');
    setLinks(sanitizeLessonLinks(ev.links));

    const sortedDates = Array.from(new Set(ev.dates || [])).sort();
    if (sortedDates.length > 1) {
      const schedule = analyzeSchoolEventSchedule(sortedDates, nonStudentDateSet);
      const firstDate = sortedDates[0];
      const lastDate = sortedDates[sortedDates.length - 1];
      const hasWeekend = sortedDates.some((d) => {
        const dow = getDayOfWeekFromIso(d);
        return dow === 0 || dow === 6;
      });
      const hasNs = sortedDates.some((d) => nonStudentDateSet.has(d));
      const savedSet = new Set(sortedDates);

      setSingleDate(firstDate);
      setRangeStartDate(firstDate);
      setRangeEndDate(lastDate);
      setSelectStep('end');
      setPickerMonthKey(firstDate.slice(0, 7));
      setIncludeWeekendsInRange(hasWeekend);
      setSkipNonStudentDays(!hasNs);

      if (schedule.kind === 'repeat') {
        const detectedWeekdays =
          schedule.weekdays.length > 0 ? schedule.weekdays : [getDayOfWeekFromIso(firstDate)];
        setDateMode('repeat');
        setRepeatIntervalWeeks(schedule.intervalWeeks);
        setRepeatWeekdays(detectedWeekdays);
        setRepeatWindow('custom');
        setRepeatStartDate(firstDate);
        setRepeatEndDate(lastDate);
        setRepeatAnchorDate(firstDate);

        const expected = generateRepeatingSchoolDates({
          startDate: firstDate,
          endDate: lastDate,
          weekdays: detectedWeekdays,
          intervalWeeks: schedule.intervalWeeks,
          minDate: bounds.minDate,
          maxDate: bounds.maxDate,
          skipDatesSet: !hasNs ? nonStudentDateSet : undefined,
          phaseAnchorDate: firstDate,
        }).dates;
        setExcludedDates(expected.filter((d) => !savedSet.has(d)));
        setPreservedDates(sortedDates);
      } else {
        setDateMode('range');
        setRepeatIntervalWeeks(1);
        setRepeatWeekdays([getDayOfWeekFromIso(firstDate)]);
        setRepeatWindow('full-year');
        setRepeatStartDate(bounds.schoolStart);
        setRepeatEndDate(bounds.schoolEnd);
        setRepeatAnchorDate(firstDate);

        const expectedRange = getDatesInRange(
          firstDate,
          lastDate,
          hasWeekend,
          bounds.minDate,
          bounds.maxDate,
          !hasNs ? nonStudentDateSet : undefined
        );
        setExcludedDates(expectedRange.filter((d) => !savedSet.has(d)));
        setPreservedDates(sortedDates);
      }
    } else {
      const onlyDate = sortedDates[0] || clampedFallback;
      setDateMode('single');
      setSingleDate(onlyDate);
      setRangeStartDate(onlyDate);
      setRangeEndDate(onlyDate);
      setSelectStep('end');
      setPickerMonthKey(onlyDate.slice(0, 7));
      setSkipNonStudentDays(true);
      setIncludeWeekendsInRange(false);
      setRepeatIntervalWeeks(1);
      setRepeatWeekdays([getDayOfWeekFromIso(onlyDate)]);
      setRepeatWindow('full-year');
      setRepeatStartDate(bounds.schoolStart);
      setRepeatEndDate(bounds.schoolEnd);
      setRepeatAnchorDate(onlyDate);
      setPreservedDates(null);
      setExcludedDates([]);
    }
  };

  useEffect(() => {
    if (!open) return;

    if (initialCopySourceEvent) {
      const rawSuggested =
        dateStr ||
        (yearConfig.quarters.q1.start >= bounds.minDate
          ? yearConfig.quarters.q1.start
          : bounds.minDate);
      const clampedDate =
        rawSuggested < bounds.minDate
          ? bounds.minDate
          : rawSuggested > bounds.maxDate
          ? bounds.maxDate
          : rawSuggested;
      setSelectedEventId(null);
      setViewMode('form');
      loadDraftFromEvent(null, clampedDate);
      setTitle(initialCopySourceEvent.title || '');
      setLocation(initialCopySourceEvent.location || '');
      setSelectedTags([...(initialCopySourceEvent.tags || [])]);
      setNotes(initialCopySourceEvent.notes || '');
      setLinks(sanitizeLessonLinks(initialCopySourceEvent.links));

      if ((initialCopySourceEvent.dates || []).length > 1) {
        const sourceSchedule = analyzeSchoolEventSchedule(initialCopySourceEvent.dates);
        if (sourceSchedule.kind === 'repeat') {
          setDateMode('repeat');
          setRepeatIntervalWeeks(sourceSchedule.intervalWeeks);
          setRepeatWeekdays(
            sourceSchedule.weekdays.length > 0
              ? sourceSchedule.weekdays
              : [getDayOfWeekFromIso(clampedDate)]
          );
          setRepeatWindow('full-year');
          setRepeatStartDate(bounds.schoolStart);
          setRepeatEndDate(bounds.schoolEnd);
          setRepeatAnchorDate(clampedDate);
        } else {
          setDateMode('range');
        }
      }
      return;
    }

    const fallbackDate = dateStr || bounds.schoolStart;

    if (initialEventId) {
      const targetEv = schoolEvents.find((e) => e.id === initialEventId) || null;
      if (targetEv) {
        setSelectedEventId(targetEv.id);
        setViewMode('form');
        loadDraftFromEvent(targetEv, fallbackDate);
        return;
      }
    }

    if (initialCreateNew || (dateStr && dayEvents.length === 0)) {
      setSelectedEventId(null);
      setViewMode('form');
      loadDraftFromEvent(null, fallbackDate);
      return;
    }

    // Multiple or >=1 existing events on this date: show day list first
    setSelectedEventId(null);
    setViewMode('list');
    loadDraftFromEvent(null, fallbackDate);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, dateStr, initialEventId, initialCreateNew, initialCopySourceEvent]);

  const effectiveAnchorForFromDate = useMemo(() => {
    const raw = repeatAnchorDate || singleDate || bounds.schoolStart;
    if (raw < bounds.minDate) return bounds.minDate;
    if (raw > bounds.schoolEnd) return bounds.schoolEnd;
    return raw;
  }, [repeatAnchorDate, singleDate, bounds.minDate, bounds.schoolEnd, bounds.schoolStart]);

  const repeatResolvedWindow = useMemo(() => {
    if (repeatWindow === 'full-year') {
      return { start: bounds.schoolStart, end: bounds.schoolEnd };
    }
    if (repeatWindow === 'from-date') {
      return { start: effectiveAnchorForFromDate, end: bounds.schoolEnd };
    }
    const start = repeatStartDate || bounds.schoolStart;
    const end = repeatEndDate && repeatEndDate >= start ? repeatEndDate : start;
    return { start, end };
  }, [
    repeatWindow,
    bounds.schoolStart,
    bounds.schoolEnd,
    effectiveAnchorForFromDate,
    repeatStartDate,
    repeatEndDate,
  ]);

  const repeatGeneration = useMemo(() => {
    return generateRepeatingSchoolDates({
      startDate: repeatResolvedWindow.start,
      endDate: repeatResolvedWindow.end,
      weekdays: repeatWeekdays,
      intervalWeeks: repeatIntervalWeeks,
      minDate: bounds.minDate,
      maxDate: bounds.maxDate,
      skipDatesSet: skipNonStudentDays ? nonStudentDateSet : undefined,
      phaseAnchorDate: repeatAnchorDate || repeatResolvedWindow.start,
    });
  }, [
    repeatResolvedWindow.start,
    repeatResolvedWindow.end,
    repeatWeekdays,
    repeatIntervalWeeks,
    bounds.minDate,
    bounds.maxDate,
    skipNonStudentDays,
    nonStudentDateSet,
    repeatAnchorDate,
  ]);

  const excludedDatesSet = useMemo(() => new Set(excludedDates), [excludedDates]);

  const computedRangeDates = useMemo(() => {
    if (dateMode === 'single') {
      return VALIDATION_LIMITS.DATE_PATTERN.test(singleDate) ? [singleDate] : [];
    }
    if (preservedDates !== null) {
      return preservedDates;
    }
    if (dateMode === 'repeat') {
      return repeatGeneration.dates.filter((d) => !excludedDatesSet.has(d));
    }
    if (!rangeStartDate) return [];
    const effectiveEnd =
      rangeEndDate && rangeEndDate >= rangeStartDate ? rangeEndDate : rangeStartDate;
    return getDatesInRange(
      rangeStartDate,
      effectiveEnd,
      includeWeekendsInRange,
      bounds.minDate,
      bounds.maxDate,
      skipNonStudentDays ? nonStudentDateSet : undefined
    ).filter((d) => !excludedDatesSet.has(d));
  }, [
    dateMode,
    singleDate,
    preservedDates,
    repeatGeneration.dates,
    excludedDatesSet,
    rangeStartDate,
    rangeEndDate,
    includeWeekendsInRange,
    bounds.minDate,
    bounds.maxDate,
    skipNonStudentDays,
    nonStudentDateSet,
  ]);

  const allTagChoices = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    for (const t of [...availableTags, ...selectedTags]) {
      const clean = t.trim();
      if (!clean) continue;
      const lower = clean.toLowerCase();
      if (seen.has(lower)) continue;
      seen.add(lower);
      list.push(clean);
    }
    return list;
  }, [availableTags, selectedTags]);

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving && !deleting && !tagSaving) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, saving, deleting, tagSaving, onClose]);

  if (!open) return null;

  const activeDisplayDate = dateStr || singleDate || rangeStartDate || bounds.minDate;
  const nonStudentInfo = dateStr ? nonStudentMap.get(dateStr) : undefined;

  const toggleTagSelection = (tag: string) => {
    setSelectedTags((prev) => {
      const lower = tag.toLowerCase();
      if (prev.some((t) => t.toLowerCase() === lower)) {
        return prev.filter((t) => t.toLowerCase() !== lower);
      }
      if (prev.length >= VALIDATION_LIMITS.SCHOOL_EVENT_TAGS_MAX) {
        return prev;
      }
      return [...prev, tag];
    });
  };

  const handleAddCustomTag = async () => {
    const clean = newTagInput.trim().slice(0, VALIDATION_LIMITS.SCHOOL_EVENT_TAG_MAX);
    if (!clean) return;
    setTagError(null);
    const exists = availableTags.some((t) => t.toLowerCase() === clean.toLowerCase());
    if (!exists) {
      if (availableTags.length >= VALIDATION_LIMITS.SCHOOL_CALENDAR_TAGS_MAX) {
        setTagError(`Max ${VALIDATION_LIMITS.SCHOOL_CALENDAR_TAGS_MAX} tags allowed per school year.`);
        return;
      }
      setTagSaving(true);
      try {
        await onUpdateTags([...availableTags, clean]);
      } catch (err) {
        setTagError(err instanceof Error ? err.message : 'Unable to save new tag.');
        setTagSaving(false);
        return;
      }
      setTagSaving(false);
    }
    if (
      !selectedTags.some((t) => t.toLowerCase() === clean.toLowerCase()) &&
      selectedTags.length < VALIDATION_LIMITS.SCHOOL_EVENT_TAGS_MAX
    ) {
      setSelectedTags((prev) => [...prev, clean]);
    }
    setNewTagInput('');
  };

  const handleDeleteTagFromPreset = async (tagToDelete: string) => {
    setTagError(null);
    setTagSaving(true);
    try {
      const nextTags = availableTags.filter(
        (t) => t.toLowerCase() !== tagToDelete.toLowerCase()
      );
      await onUpdateTags(nextTags);
      setSelectedTags((prev) =>
        prev.filter((t) => t.toLowerCase() !== tagToDelete.toLowerCase())
      );
    } catch (err) {
      setTagError(err instanceof Error ? err.message : 'Unable to delete tag.');
    } finally {
      setTagSaving(false);
    }
  };

  const handleRestoreDefaultTags = async () => {
    setTagError(null);
    setTagSaving(true);
    try {
      const merged = [...availableTags];
      for (const def of DEFAULT_SCHOOL_CALENDAR_TAGS) {
        if (!merged.some((t) => t.toLowerCase() === def.toLowerCase())) {
          merged.push(def);
        }
      }
      await onUpdateTags(merged.slice(0, VALIDATION_LIMITS.SCHOOL_CALENDAR_TAGS_MAX));
    } catch (err) {
      setTagError(err instanceof Error ? err.message : 'Unable to restore starter tags.');
    } finally {
      setTagSaving(false);
    }
  };

  const handleAddLink = () => {
    const trimmedUrl = newLinkUrl.trim();
    if (!trimmedUrl) {
      setLinkError('Enter an http:// or https:// URL.');
      return;
    }
    if (!isValidHttpUrl(trimmedUrl)) {
      setLinkError('Link must start with http:// or https://.');
      return;
    }
    if (links.length >= VALIDATION_LIMITS.ENTRY_LINKS_MAX) {
      setLinkError(`Max ${VALIDATION_LIMITS.ENTRY_LINKS_MAX} links per event.`);
      return;
    }
    setLinks(
      sanitizeLessonLinks([
        ...links,
        { label: newLinkLabel.trim() || 'Event Link', url: trimmedUrl },
      ])
    );
    setNewLinkLabel('');
    setNewLinkUrl('');
    setLinkError(null);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit) return;
    setErrorMsg(null);
    setLinkError(null);

    const cleanTitle = title.trim();
    if (!cleanTitle) {
      setErrorMsg('Please enter an event title.');
      return;
    }

    let finalLinks = links;
    if (newLinkUrl.trim()) {
      if (!isValidHttpUrl(newLinkUrl.trim())) {
        setLinkError('Pending URL must start with http:// or https://.');
        return;
      }
      if (links.length >= VALIDATION_LIMITS.ENTRY_LINKS_MAX) {
        setLinkError(`Max ${VALIDATION_LIMITS.ENTRY_LINKS_MAX} links per event.`);
        return;
      }
      finalLinks = sanitizeLessonLinks([
        ...links,
        { label: newLinkLabel.trim() || 'Event Link', url: newLinkUrl.trim() },
      ]);
      setLinks(finalLinks);
      setNewLinkLabel('');
      setNewLinkUrl('');
    }

    if (computedRangeDates.length === 0) {
      setErrorMsg('Please select at least one valid date within the school year.');
      return;
    }
    if (computedRangeDates.length > VALIDATION_LIMITS.SCHOOL_EVENT_DATES_MAX) {
      setErrorMsg(
        `An event can span up to ${VALIDATION_LIMITS.SCHOOL_EVENT_DATES_MAX} dates at a time.`
      );
      return;
    }

    setSaving(true);
    try {
      const payload: Omit<SchoolEventInput, 'schoolYear'> = {
        title: cleanTitle,
        location: location.trim(),
        tags: selectedTags,
        links: finalLinks,
        notes: notes.trim(),
        dates: computedRangeDates,
      };
      if (editingEvent) {
        await onUpdateEvent(editingEvent.id, payload);
      } else {
        await onCreateEvent(payload);
        if (initialCopySourceEvent && onJumpToDate && computedRangeDates[0]) {
          onJumpToDate(computedRangeDates[0]);
        }
      }
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save school event.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteWholeEvent = async () => {
    if (!editingEvent || !canEdit) return;
    setDeleting(true);
    setErrorMsg(null);
    try {
      await onDeleteEvent(editingEvent.id);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to delete event.');
    } finally {
      setDeleting(false);
    }
  };

  const handleRemoveSingleDayFromEvent = async () => {
    if (!editingEvent || !dateStr || !canEdit) return;
    const remaining = editingEvent.dates.filter((d) => d !== dateStr);
    if (remaining.length === 0) {
      await handleDeleteWholeEvent();
      return;
    }
    setDeleting(true);
    setErrorMsg(null);
    try {
      await onUpdateEvent(editingEvent.id, {
        title: editingEvent.title,
        location: editingEvent.location || '',
        tags: editingEvent.tags || [],
        links: editingEvent.links || [],
        notes: editingEvent.notes || '',
        dates: remaining,
      });
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to remove day from event.');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="no-print fixed inset-0 z-50 flex justify-end">
      <div
        className="fixed inset-0 bg-slate-900/40"
        onClick={onClose}
        aria-hidden="true"
      />

      <div
        role="dialog"
        aria-modal="true"
        aria-label="School Event Editor"
        className="relative z-10 w-full max-w-xl bg-white h-full shadow-2xl border-l border-slate-200 flex flex-col"
      >
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 flex items-start justify-between gap-4 bg-slate-50/70">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-indigo-100 text-indigo-800 border border-indigo-200 text-[11px] font-bold">
                <CalendarDays className="w-3 h-3" />
                School Calendar · {yearConfig.label}
              </span>
              {initialCopySourceEvent && (
                <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-200 text-[11px] font-bold">
                  Copy from Prior Year
                </span>
              )}
            </div>
            <h2 className="mt-1.5 text-base font-bold text-slate-900">
              {viewMode === 'list'
                ? formatLongDate(activeDisplayDate)
                : editingEvent
                ? canEdit
                  ? 'Edit School Event'
                  : editingEvent.title
                : initialCopySourceEvent
                ? 'Copy Event to This School Year'
                : dateStr
                ? `Add Event · ${formatShortDate(dateStr)}`
                : 'Add School Event'}
            </h2>
            {viewMode === 'list' && (
              <p className="text-xs text-slate-500 mt-0.5">
                {dayEvents.length} {dayEvents.length === 1 ? 'event' : 'events'} scheduled
              </p>
            )}
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close drawer"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {nonStudentInfo && (
            <div
              className={`rounded-lg px-3.5 py-2.5 border text-xs font-medium flex items-center justify-between gap-2 ${
                nonStudentInfo.type === 'pd'
                  ? 'bg-blue-50 border-blue-200 text-blue-950'
                  : 'bg-yellow-50 border-yellow-300 text-yellow-950'
              }`}
            >
              <span>
                <strong>
                  {nonStudentInfo.type === 'pd'
                    ? 'PD Day'
                    : nonStudentInfo.type === 'holiday'
                    ? 'Holiday'
                    : 'No School'}
                  :
                </strong>{' '}
                {nonStudentInfo.label}
              </span>
            </div>
          )}

          {/* Multi-Event List View for Clicked Date */}
          {viewMode === 'list' && dateStr && (
            <div className="space-y-4">
              {canEdit && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedEventId(null);
                    setViewMode('form');
                    loadDraftFromEvent(null, dateStr);
                  }}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg shadow-xs cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  Add Event on {formatShortDate(dateStr)}
                </button>
              )}

              {dayEvents.length === 0 ? (
                <div className="text-center py-8 px-4 border border-dashed border-slate-200 rounded-xl bg-slate-50/50 space-y-2">
                  <p className="text-sm font-semibold text-slate-700">
                    No school events on {formatShortDate(dateStr)}
                  </p>
                  {canEdit && (
                    <p className="text-xs text-slate-500">
                      Click “Add Event” above to schedule an assembly, spirit day, testing window, or event.
                    </p>
                  )}
                </div>
              ) : (
                <div className="space-y-2.5">
                  <div className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                    {canEdit ? 'Click an event to edit' : 'Scheduled events on this date'}
                  </div>

                  {dayEvents.map((ev) => {
                    const primaryTheme = getSchoolEventTagTheme(ev.tags[0] || '');
                    const isMulti = ev.dates.length > 1;
                    return (
                      <div
                        key={ev.id}
                        className={`rounded-xl border p-3.5 transition-colors space-y-2 ${primaryTheme.cardClasses}`}
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0 space-y-1.5">
                            {ev.tags.length > 0 && (
                              <div className="flex flex-wrap gap-1">
                                {ev.tags.map((tag) => {
                                  const tTheme = getSchoolEventTagTheme(tag);
                                  return (
                                    <span
                                      key={tag}
                                      className={`px-2 py-0.5 rounded text-[10px] font-bold leading-none ${tTheme.badgeClasses}`}
                                    >
                                      {tag}
                                    </span>
                                  );
                                })}
                              </div>
                            )}
                            <h3 className="text-sm font-bold text-slate-900 leading-snug">
                              {ev.title}
                            </h3>
                          </div>

                          <button
                            type="button"
                            onClick={() => {
                              setSelectedEventId(ev.id);
                              setViewMode('form');
                              loadDraftFromEvent(ev, dateStr);
                            }}
                            className="px-2.5 py-1 text-xs font-semibold text-indigo-700 bg-white border border-indigo-200 hover:bg-indigo-50 rounded-md shrink-0 cursor-pointer"
                          >
                            {canEdit ? 'Edit event' : 'Details'}
                          </button>
                        </div>

                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
                          {isMulti && (
                            <span className="inline-flex items-center gap-1 font-medium text-slate-700 tabular-nums">
                              <CalendarRange className="w-3.5 h-3.5 text-slate-500" />
                              {analyzeSchoolEventSchedule(ev.dates, nonStudentDateSet).summaryLabel}
                            </span>
                          )}
                          {ev.location && (
                            <span className="inline-flex items-center gap-1 font-medium text-slate-700">
                              <MapPin className="w-3.5 h-3.5 text-slate-500" />
                              {ev.location}
                            </span>
                          )}
                        </div>

                        {ev.notes && (
                          <p className="text-xs text-slate-700 whitespace-pre-wrap leading-relaxed">
                            {ev.notes}
                          </p>
                        )}

                        {ev.links && ev.links.length > 0 && (
                          <div className="flex flex-wrap gap-1.5 pt-0.5">
                            {ev.links.map((lk, idx) => (
                              <a
                                key={`${lk.url}-${idx}`}
                                href={lk.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white border border-slate-200 text-[11px] font-semibold text-indigo-700 hover:bg-indigo-50"
                              >
                                <ExternalLink className="w-3 h-3" />
                                {lk.label}
                              </a>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Event Form or Read-Only Details View */}
          {viewMode === 'form' && (
            <>
              {dateStr && dayEvents.length > 0 && !initialCopySourceEvent && (
                <div className="flex items-center justify-between gap-2 pb-1 border-b border-slate-100">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedEventId(null);
                      setViewMode('list');
                      setErrorMsg(null);
                    }}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-700 hover:text-indigo-800 cursor-pointer"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    Back to all events on {formatShortDate(dateStr)} ({dayEvents.length})
                  </button>

                  {canEdit && editingEvent && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedEventId(null);
                        loadDraftFromEvent(null, dateStr);
                      }}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-slate-600 hover:text-indigo-700 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Add another
                    </button>
                  )}
                </div>
              )}

              {!canEdit && editingEvent ? (
                <div className="space-y-4">
                  {editingEvent.tags.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {editingEvent.tags.map((tag) => {
                        const tTheme = getSchoolEventTagTheme(tag);
                        return (
                          <span
                            key={tag}
                            className={`px-2.5 py-1 rounded-md text-xs font-bold ${tTheme.badgeClasses}`}
                          >
                            {tag}
                          </span>
                        );
                      })}
                    </div>
                  )}

                  <div>
                    <div className="text-[11px] font-bold uppercase tracking-wide text-slate-400">
                      Dates
                    </div>
                    <p className="text-sm font-semibold text-slate-900 mt-0.5">
                      {editingEvent.dates.length > 1
                        ? analyzeSchoolEventSchedule(editingEvent.dates, nonStudentDateSet)
                            .summaryLabel
                        : formatLongDate(editingEvent.startDate)}
                    </p>
                  </div>

                  {editingEvent.location && (
                    <div>
                      <div className="text-[11px] font-bold uppercase tracking-wide text-slate-400">
                        Location
                      </div>
                      <p className="text-sm text-slate-800 mt-0.5 flex items-center gap-1.5">
                        <MapPin className="w-4 h-4 text-slate-500" />
                        {editingEvent.location}
                      </p>
                    </div>
                  )}

                  {editingEvent.notes && (
                    <div>
                      <div className="text-[11px] font-bold uppercase tracking-wide text-slate-400">
                        Notes
                      </div>
                      <p className="text-sm text-slate-700 mt-1 whitespace-pre-wrap leading-relaxed bg-slate-50 border border-slate-200 rounded-lg p-3">
                        {editingEvent.notes}
                      </p>
                    </div>
                  )}

                  {editingEvent.links && editingEvent.links.length > 0 && (
                    <div>
                      <div className="text-[11px] font-bold uppercase tracking-wide text-slate-400 mb-1.5">
                        Links
                      </div>
                      <div className="space-y-1.5">
                        {editingEvent.links.map((lk, idx) => (
                          <a
                            key={`${lk.url}-${idx}`}
                            href={lk.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-slate-200 hover:bg-indigo-50/70 text-xs font-semibold text-indigo-700"
                          >
                            <span className="truncate">{lk.label}</span>
                            <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                          </a>
                        ))}
                      </div>
                    </div>
                  )}

                  {editingEvent.updatedBy && (
                    <p className="text-[11px] text-slate-400 pt-2 border-t border-slate-100">
                      Last updated by {editingEvent.updatedBy}
                    </p>
                  )}
                </div>
              ) : (
                <form id="school-event-form" onSubmit={handleSave} className="space-y-5">
                  {/* Title */}
                  <div>
                    <label
                      htmlFor="school-event-title"
                      className="block text-xs font-bold text-slate-800 mb-1.5"
                    >
                      Event Title <span className="text-red-600">*</span>
                    </label>
                    <input
                      id="school-event-title"
                      type="text"
                      required
                      maxLength={VALIDATION_LIMITS.SCHOOL_EVENT_TITLE_MAX}
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      placeholder="e.g., Fall PBIS Rally, ELA SBAC Testing, Honor Roll..."
                      className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-indigo-600"
                    />
                  </div>

                  {/* Tags + Tag Manager */}
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <label className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                        <Tag className="w-3.5 h-3.5 text-slate-500" />
                        Event Tags
                      </label>
                      {availableTags.length < DEFAULT_SCHOOL_CALENDAR_TAGS.length && (
                        <button
                          type="button"
                          disabled={tagSaving}
                          onClick={() => void handleRestoreDefaultTags()}
                          className="inline-flex items-center gap-1 text-[11px] font-semibold text-indigo-700 hover:text-indigo-800 cursor-pointer"
                        >
                          <RotateCcw className="w-3 h-3" />
                          Restore preset tags
                        </button>
                      )}
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      {allTagChoices.map((tag) => {
                        const isSelected = selectedTags.some(
                          (t) => t.toLowerCase() === tag.toLowerCase()
                        );
                        const isPreset = availableTags.some(
                          (t) => t.toLowerCase() === tag.toLowerCase()
                        );
                        const tTheme = getSchoolEventTagTheme(tag);
                        return (
                          <div
                            key={tag}
                            className={`inline-flex items-center rounded-md border text-xs font-semibold transition-colors overflow-hidden ${
                              isSelected
                                ? tTheme.badgeClasses
                                : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => toggleTagSelection(tag)}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 cursor-pointer"
                            >
                              {isSelected && <Check className="w-3 h-3" />}
                              <span>{tag}</span>
                            </button>
                            {isPreset && (
                              <button
                                type="button"
                                disabled={tagSaving}
                                title={`Delete "${tag}" tag from School Calendar`}
                                aria-label={`Delete ${tag} tag`}
                                onClick={() => void handleDeleteTagFromPreset(tag)}
                                className={`pr-1.5 pl-0.5 py-1 cursor-pointer transition-opacity ${
                                  isSelected
                                    ? 'text-white/80 hover:text-white'
                                    : 'text-slate-400 hover:text-red-600'
                                }`}
                              >
                                <X className="w-3 h-3" />
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    {/* Add New Tag */}
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        maxLength={VALIDATION_LIMITS.SCHOOL_EVENT_TAG_MAX}
                        value={newTagInput}
                        onChange={(e) => setNewTagInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            void handleAddCustomTag();
                          }
                        }}
                        placeholder="Add new tag (e.g., Field Trip, Picture Day)..."
                        className="flex-1 px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-indigo-600"
                      />
                      <button
                        type="button"
                        disabled={tagSaving || !newTagInput.trim()}
                        onClick={() => void handleAddCustomTag()}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-lg cursor-pointer disabled:opacity-40"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Add Tag
                      </button>
                    </div>
                    {tagError && <p className="text-xs text-red-700 font-medium">{tagError}</p>}
                  </div>

                  {/* Location */}
                  <div>
                    <label
                      htmlFor="school-event-location"
                      className="block text-xs font-bold text-slate-800 mb-1.5"
                    >
                      Location <span className="text-slate-400 font-normal">(optional)</span>
                    </label>
                    <div className="relative">
                      <MapPin className="w-4 h-4 text-slate-400 absolute left-3 top-2.5 pointer-events-none" />
                      <input
                        id="school-event-location"
                        type="text"
                        maxLength={VALIDATION_LIMITS.SCHOOL_EVENT_LOCATION_MAX}
                        value={location}
                        onChange={(e) => setLocation(e.target.value)}
                        placeholder="e.g., Main Gym, MPR, Library, Campus-Wide"
                        className="w-full pl-9 pr-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-indigo-600"
                      />
                    </div>
                  </div>

                  {/* Date / Multi-Day Range / Repeat */}
                  <div className="space-y-3 bg-slate-50 border border-slate-200 rounded-xl p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                        {dateMode === 'repeat' ? (
                          <Repeat className="w-4 h-4 text-indigo-600" />
                        ) : (
                          <CalendarRange className="w-4 h-4 text-indigo-600" />
                        )}
                        Date / Schedule
                      </span>
                      <div className="inline-flex rounded-lg border border-slate-300 bg-white p-0.5">
                        <button
                          type="button"
                          onClick={() => {
                            setDateMode('single');
                            setPreservedDates(null);
                            setExcludedDates([]);
                            if (!singleDate && rangeStartDate) {
                              setSingleDate(rangeStartDate);
                            }
                          }}
                          className={`px-2.5 py-1 text-xs font-semibold rounded-md cursor-pointer ${
                            dateMode === 'single'
                              ? 'bg-indigo-600 text-white'
                              : 'text-slate-600 hover:bg-slate-50'
                          }`}
                        >
                          Single Day
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setDateMode('range');
                            setPreservedDates(null);
                            setExcludedDates([]);
                            if (!rangeStartDate && singleDate) {
                              setRangeStartDate(singleDate);
                              setRangeEndDate(singleDate);
                              setPickerMonthKey(singleDate.slice(0, 7));
                            }
                          }}
                          className={`px-2.5 py-1 text-xs font-semibold rounded-md cursor-pointer ${
                            dateMode === 'range'
                              ? 'bg-indigo-600 text-white'
                              : 'text-slate-600 hover:bg-slate-50'
                          }`}
                        >
                          Date Range
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const anchor = singleDate || rangeStartDate || dateStr || bounds.schoolStart;
                            setDateMode('repeat');
                            setPreservedDates(null);
                            setExcludedDates([]);
                            setRepeatAnchorDate(anchor);
                            if (dateMode === 'single' && anchor) {
                              setRepeatWeekdays([getDayOfWeekFromIso(anchor)]);
                            } else if (repeatWeekdays.length === 0) {
                              setRepeatWeekdays([getDayOfWeekFromIso(anchor)]);
                            }
                            if (!repeatStartDate) setRepeatStartDate(bounds.schoolStart);
                            if (!repeatEndDate) setRepeatEndDate(bounds.schoolEnd);
                          }}
                          className={`px-2.5 py-1 text-xs font-semibold rounded-md cursor-pointer inline-flex items-center gap-1 ${
                            dateMode === 'repeat'
                              ? 'bg-indigo-600 text-white'
                              : 'text-slate-600 hover:bg-slate-50'
                          }`}
                        >
                          <Repeat className="w-3 h-3" />
                          Repeat
                        </button>
                      </div>
                    </div>

                    {dateMode === 'single' ? (
                      <div className="space-y-1.5">
                        <input
                          type="date"
                          required
                          min={bounds.minDate}
                          max={bounds.maxDate}
                          value={singleDate}
                          onChange={(e) => {
                            const val = e.target.value;
                            setSingleDate(val);
                            setRangeStartDate(val);
                            setRangeEndDate(val);
                            setRepeatAnchorDate(val);
                            setPreservedDates(null);
                            setExcludedDates([]);
                            if (val) setPickerMonthKey(val.slice(0, 7));
                          }}
                          className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-indigo-600"
                        />
                        {singleDate && nonStudentMap.has(singleDate) && (
                          <p className="text-[11px] font-medium text-amber-800">
                            Note: {formatShortDate(singleDate)} is marked as “
                            {nonStudentMap.get(singleDate)?.label}”.
                          </p>
                        )}
                      </div>
                    ) : dateMode === 'range' ? (
                      <RangeDateCalendarPicker
                        yearConfig={yearConfig}
                        startDate={rangeStartDate}
                        endDate={rangeEndDate}
                        selectStep={selectStep}
                        pickerMonthKey={pickerMonthKey}
                        skipNonStudentDays={skipNonStudentDays}
                        includeWeekendsInRange={includeWeekendsInRange}
                        isExistingSeries={Boolean(editingEvent && editingEvent.dates.length > 1)}
                        onChangeStartDate={(iso) => {
                          setPreservedDates(null);
                          setExcludedDates([]);
                          setRangeStartDate(iso);
                          if (iso) setSingleDate(iso);
                        }}
                        onChangeEndDate={(iso) => {
                          setPreservedDates(null);
                          setExcludedDates([]);
                          setRangeEndDate(iso);
                        }}
                        onChangeSelectStep={setSelectStep}
                        onChangePickerMonthKey={setPickerMonthKey}
                        onChangeSkipNonStudentDays={(skip) => {
                          setPreservedDates(null);
                          setSkipNonStudentDays(skip);
                        }}
                        onChangeIncludeWeekends={(include) => {
                          setPreservedDates(null);
                          setIncludeWeekendsInRange(include);
                        }}
                        rangeDatesCount={computedRangeDates.length}
                      />
                    ) : (
                      <div className="space-y-3.5">
                        {/* Frequency */}
                        <div className="space-y-1.5">
                          <div className="text-[11px] font-semibold text-slate-600">
                            Frequency
                          </div>
                          <div className="grid grid-cols-2 gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                setPreservedDates(null);
                                setExcludedDates([]);
                                setRepeatIntervalWeeks(1);
                              }}
                              className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
                                repeatIntervalWeeks === 1
                                  ? 'bg-indigo-600 text-white border-indigo-600'
                                  : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                              }`}
                            >
                              Every week
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setPreservedDates(null);
                                setExcludedDates([]);
                                setRepeatIntervalWeeks(2);
                              }}
                              className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
                                repeatIntervalWeeks === 2
                                  ? 'bg-indigo-600 text-white border-indigo-600'
                                  : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                              }`}
                            >
                              Every 2 weeks
                            </button>
                          </div>
                        </div>

                        {/* Day(s) of Week */}
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[11px] font-semibold text-slate-600">
                              Repeat on
                            </span>
                            {repeatWeekdays.length === 0 && (
                              <span className="text-[11px] font-semibold text-red-600">
                                Pick at least 1 weekday
                              </span>
                            )}
                          </div>
                          <div className="grid grid-cols-7 gap-1">
                            {SCHOOL_EVENT_WEEKDAY_OPTIONS.map((opt) => {
                              const active = repeatWeekdays.includes(opt.value);
                              return (
                                <button
                                  key={opt.value}
                                  type="button"
                                  onClick={() => {
                                    setPreservedDates(null);
                                    setExcludedDates([]);
                                    setRepeatWeekdays((prev) =>
                                      prev.includes(opt.value)
                                        ? prev.filter((d) => d !== opt.value)
                                        : [...prev, opt.value]
                                    );
                                  }}
                                  className={`py-1.5 text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
                                    active
                                      ? 'bg-indigo-600 text-white border-indigo-600 shadow-2xs'
                                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                                  }`}
                                >
                                  {opt.short}
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        {/* Date Span */}
                        <div className="space-y-2">
                          <div className="text-[11px] font-semibold text-slate-600">
                            Schedule Window
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setPreservedDates(null);
                                setExcludedDates([]);
                                setRepeatWindow('full-year');
                              }}
                              className={`px-2.5 py-1.5 text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
                                repeatWindow === 'full-year'
                                  ? 'bg-slate-900 text-white border-slate-900'
                                  : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                              }`}
                            >
                              Full School Year ({formatShortDate(bounds.schoolStart)} –{' '}
                              {formatShortDate(bounds.schoolEnd)})
                            </button>
                            {effectiveAnchorForFromDate > bounds.schoolStart &&
                              effectiveAnchorForFromDate <= bounds.schoolEnd && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setPreservedDates(null);
                                    setExcludedDates([]);
                                    setRepeatWindow('from-date');
                                  }}
                                  className={`px-2.5 py-1.5 text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
                                    repeatWindow === 'from-date'
                                      ? 'bg-slate-900 text-white border-slate-900'
                                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                                  }`}
                                >
                                  From {formatShortDate(effectiveAnchorForFromDate)} –{' '}
                                  {formatShortDate(bounds.schoolEnd)}
                                </button>
                              )}
                            <button
                              type="button"
                              onClick={() => {
                                setPreservedDates(null);
                                setExcludedDates([]);
                                setRepeatWindow('custom');
                                setRepeatStartDate(repeatResolvedWindow.start);
                                setRepeatEndDate(repeatResolvedWindow.end);
                              }}
                              className={`px-2.5 py-1.5 text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
                                repeatWindow === 'custom'
                                  ? 'bg-slate-900 text-white border-slate-900'
                                  : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                              }`}
                            >
                              Custom Dates
                            </button>
                          </div>

                          {repeatWindow === 'custom' && (
                            <div className="grid grid-cols-2 gap-2 pt-1">
                              <div>
                                <label
                                  htmlFor="repeat-start-date"
                                  className="block text-[11px] font-medium text-slate-600 mb-1"
                                >
                                  Start Date
                                </label>
                                <input
                                  id="repeat-start-date"
                                  type="date"
                                  min={bounds.minDate}
                                  max={bounds.maxDate}
                                  value={repeatStartDate}
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    setPreservedDates(null);
                                    setExcludedDates([]);
                                    setRepeatStartDate(val);
                                    if (val) setRepeatAnchorDate(val);
                                    if (val && repeatEndDate && val > repeatEndDate) {
                                      setRepeatEndDate(val);
                                    }
                                  }}
                                  className="w-full px-2.5 py-1.5 text-xs text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-indigo-600"
                                />
                              </div>
                              <div>
                                <label
                                  htmlFor="repeat-end-date"
                                  className="block text-[11px] font-medium text-slate-600 mb-1"
                                >
                                  End Date
                                </label>
                                <input
                                  id="repeat-end-date"
                                  type="date"
                                  min={repeatStartDate || bounds.minDate}
                                  max={bounds.maxDate}
                                  value={repeatEndDate}
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    setPreservedDates(null);
                                    setExcludedDates([]);
                                    setRepeatEndDate(val);
                                    if (val && repeatStartDate && val < repeatStartDate) {
                                      setRepeatStartDate(val);
                                    }
                                  }}
                                  className="w-full px-2.5 py-1.5 text-xs text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-indigo-600"
                                />
                              </div>
                            </div>
                          )}
                        </div>

                        {/* Non-student skip toggle + live count */}
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                          <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={skipNonStudentDays}
                              onChange={(e) => {
                                setPreservedDates(null);
                                setSkipNonStudentDays(e.target.checked);
                              }}
                              className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                            />
                            Skip Holidays / PD / No School Days
                          </label>

                          <span className="px-2 py-0.5 rounded border bg-indigo-50 text-indigo-800 border-indigo-200 text-xs font-semibold tabular-nums">
                            {computedRangeDates.length}{' '}
                            {computedRangeDates.length === 1 ? 'date' : 'dates'}
                          </span>
                        </div>

                        {skipNonStudentDays &&
                          repeatGeneration.skippedNonStudentDates.length > 0 && (
                            <p className="text-[11px] text-slate-500">
                              Automatically skips{' '}
                              <strong className="text-slate-700">
                                {repeatGeneration.skippedNonStudentDates.length}
                              </strong>{' '}
                              {repeatGeneration.skippedNonStudentDates.length === 1
                                ? 'non-school day'
                                : 'non-school days'}{' '}
                              ({repeatWeekdays.length > 0 ? formatWeekdayListShort(repeatWeekdays) : 'selected'}{' '}
                              falling on Holidays / PD / Breaks).
                            </p>
                          )}
                      </div>
                    )}

                    {/* Collapsible Individual Date Review / Removal (available in both Repeat & Range modes) */}
                    {dateMode !== 'single' &&
                      (computedRangeDates.length > 0 || excludedDates.length > 0) && (
                        <div className="pt-2 border-t border-slate-200/80 space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => setDatesReviewExpanded((prev) => !prev)}
                              className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-700 hover:text-indigo-800 cursor-pointer"
                            >
                              {datesReviewExpanded ? (
                                <ChevronUp className="w-3.5 h-3.5" />
                              ) : (
                                <ChevronDown className="w-3.5 h-3.5" />
                              )}
                              <span>
                                Review / remove individual dates ({computedRangeDates.length})
                              </span>
                            </button>

                            {excludedDates.length > 0 && (
                              <span className="text-[11px] font-medium text-amber-800">
                                {excludedDates.length} removed
                              </span>
                            )}
                          </div>

                          {datesReviewExpanded && (
                            <div className="bg-white border border-slate-200 rounded-lg p-2.5 space-y-2.5 max-h-48 overflow-y-auto">
                              {computedRangeDates.length > 0 && (
                                <div className="flex flex-wrap gap-1.5">
                                  {computedRangeDates.map((iso) => {
                                    const onlyOneLeft = computedRangeDates.length <= 1;
                                    return (
                                      <span
                                        key={iso}
                                        className="inline-flex items-center gap-1 pl-2 pr-1 py-0.5 rounded-md bg-slate-100 border border-slate-200 text-[11px] font-medium text-slate-800 tabular-nums"
                                      >
                                        <span>{formatShortDate(iso)}</span>
                                        <button
                                          type="button"
                                          disabled={onlyOneLeft}
                                          title={
                                            onlyOneLeft
                                              ? 'At least 1 date is required (use Delete below to remove the event)'
                                              : `Remove ${formatShortDate(iso)}`
                                          }
                                          aria-label={`Remove ${formatShortDate(iso)}`}
                                          onClick={() => {
                                            if (onlyOneLeft) return;
                                            setPreservedDates((prev) =>
                                              prev !== null
                                                ? prev.filter((d) => d !== iso)
                                                : null
                                            );
                                            setExcludedDates((prev) =>
                                              prev.includes(iso)
                                                ? prev
                                                : [...prev, iso].sort()
                                            );
                                          }}
                                          className="p-0.5 rounded text-slate-400 hover:text-red-600 hover:bg-red-50 disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
                                        >
                                          <X className="w-3 h-3" />
                                        </button>
                                      </span>
                                    );
                                  })}
                                </div>
                              )}

                              {excludedDates.length > 0 && (
                                <div className="pt-2 border-t border-slate-100 space-y-1">
                                  <div className="text-[10px] font-bold uppercase tracking-wide text-slate-400">
                                    Removed dates (click to restore)
                                  </div>
                                  <div className="flex flex-wrap gap-1.5">
                                    {excludedDates.map((iso) => (
                                      <button
                                        key={iso}
                                        type="button"
                                        onClick={() => {
                                          setExcludedDates((prev) =>
                                            prev.filter((d) => d !== iso)
                                          );
                                          setPreservedDates((prev) =>
                                            prev !== null
                                              ? Array.from(new Set([...prev, iso])).sort()
                                              : null
                                          );
                                        }}
                                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-50 border border-amber-200 text-[11px] font-semibold text-amber-900 hover:bg-amber-100 cursor-pointer tabular-nums"
                                      >
                                        <Plus className="w-3 h-3" />
                                        {formatShortDate(iso)}
                                      </button>
                                    ))}
                                  </div>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      )}
                  </div>

                  {/* Links */}
                  <div className="space-y-2.5">
                    <label className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                      <Link2 className="w-3.5 h-3.5 text-slate-500" />
                      Links <span className="text-slate-400 font-normal">(optional)</span>
                    </label>

                    {links.length > 0 && (
                      <div className="space-y-1.5">
                        {links.map((lk, idx) => (
                          <div
                            key={`${lk.url}-${idx}`}
                            className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-xs"
                          >
                            <a
                              href={lk.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="min-w-0 flex-1 flex items-center gap-1.5 text-indigo-700 hover:underline font-medium"
                            >
                              <ExternalLink className="w-3 h-3 shrink-0" />
                              <span className="truncate font-semibold">{lk.label}</span>
                              <span className="text-slate-400 truncate hidden sm:inline">
                                ({lk.url})
                              </span>
                            </a>
                            <button
                              type="button"
                              onClick={() =>
                                setLinks((prev) => prev.filter((_, i) => i !== idx))
                              }
                              aria-label="Remove link"
                              className="text-slate-400 hover:text-red-600 p-0.5 cursor-pointer"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-5 gap-2">
                      <input
                        type="text"
                        maxLength={VALIDATION_LIMITS.LINK_LABEL_MAX}
                        value={newLinkLabel}
                        onChange={(e) => {
                          setNewLinkLabel(e.target.value);
                          if (linkError) setLinkError(null);
                        }}
                        placeholder="Label (e.g. Bell Schedule)"
                        className="sm:col-span-2 px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-indigo-600"
                      />
                      <div className="sm:col-span-3 flex gap-1.5">
                        <input
                          type="url"
                          maxLength={VALIDATION_LIMITS.LINK_URL_MAX}
                          value={newLinkUrl}
                          onChange={(e) => {
                            setNewLinkUrl(e.target.value);
                            if (linkError) setLinkError(null);
                          }}
                          placeholder="https://..."
                          className="flex-1 min-w-0 px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-indigo-600"
                        />
                        <button
                          type="button"
                          onClick={handleAddLink}
                          className="px-2.5 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg shrink-0 cursor-pointer"
                        >
                          Add
                        </button>
                      </div>
                    </div>
                    {linkError && <p className="text-xs text-red-700 font-medium">{linkError}</p>}
                  </div>

                  {/* Notes */}
                  <div>
                    <label
                      htmlFor="school-event-notes"
                      className="block text-xs font-bold text-slate-800 mb-1.5"
                    >
                      Notes <span className="text-slate-400 font-normal">(optional)</span>
                    </label>
                    <textarea
                      id="school-event-notes"
                      rows={3}
                      maxLength={VALIDATION_LIMITS.SCHOOL_EVENT_NOTES_MAX}
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      placeholder="Details, grade-level times, bell schedule adjustments, setup notes..."
                      className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-indigo-600"
                    />
                  </div>

                  {errorMsg && (
                    <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs font-medium text-red-700">
                      {errorMsg}
                    </div>
                  )}
                </form>
              )}
            </>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
          {viewMode === 'form' && canEdit ? (
            <>
              <div className="flex flex-wrap items-center gap-2">
                {editingEvent && !confirmDeleteOpen && (
                  <button
                    type="button"
                    disabled={saving || deleting}
                    onClick={() => setConfirmDeleteOpen(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 rounded-lg cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Delete
                  </button>
                )}

                {editingEvent && confirmDeleteOpen && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {dateStr &&
                      editingEvent.dates.length > 1 &&
                      editingEvent.dates.includes(dateStr) && (
                        <button
                          type="button"
                          disabled={deleting}
                          onClick={() => void handleRemoveSingleDayFromEvent()}
                          className="px-2.5 py-1.5 text-xs font-semibold text-red-700 bg-white border border-red-300 hover:bg-red-50 rounded-lg cursor-pointer"
                        >
                          {deleting
                            ? 'Removing...'
                            : `Remove ${formatShortDate(dateStr)} only`}
                        </button>
                      )}
                    <button
                      type="button"
                      disabled={deleting}
                      onClick={() => void handleDeleteWholeEvent()}
                      className="px-2.5 py-1.5 text-xs font-bold text-white bg-red-600 hover:bg-red-700 rounded-lg cursor-pointer"
                    >
                      {deleting
                        ? 'Deleting...'
                        : editingEvent.dates.length > 1
                        ? `Delete all ${editingEvent.dates.length} days`
                        : 'Confirm Delete'}
                    </button>
                    <button
                      type="button"
                      disabled={deleting}
                      onClick={() => setConfirmDeleteOpen(false)}
                      className="px-2 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                )}
              </div>

              <div className="flex items-center gap-2 ml-auto">
                <button
                  type="button"
                  disabled={saving || deleting}
                  onClick={onClose}
                  className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  form="school-event-form"
                  disabled={saving || deleting}
                  className="px-4 py-2 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg shadow-xs cursor-pointer disabled:opacity-50"
                >
                  {saving
                    ? 'Saving...'
                    : editingEvent
                    ? 'Save Changes'
                    : initialCopySourceEvent
                    ? 'Create Event in Current Year'
                    : 'Save Event'}
                </button>
              </div>
            </>
          ) : (
            <div className="w-full flex justify-end">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
              >
                Close
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
