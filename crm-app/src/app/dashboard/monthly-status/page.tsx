'use client';

import { useState, useEffect, useMemo, useRef, type ReactNode } from 'react';
import { useSession } from 'next-auth/react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  CheckCircle, XCircle, Clock, User, Phone, MapPin,
  Building2, Calendar, Edit3, Save, X, Loader2, RefreshCw,
  Users, Target, Search, ChevronRight, ChevronLeft, Sparkles, Banknote,
} from 'lucide-react';
import Link from 'next/link';
import { formatDateHe, isStatusPeriodCandidate } from '@/lib/candidate-hired-dates';
import { buildCandidateStatusPayload, updateCandidateStatusBatch, type CandidateQuickStatus } from '@/lib/candidate-bulk-status';
import { StatusPositionPickerModal, type StatusPositionSelection } from '@/components/status-position-picker-modal';

interface Application {
  id: string;
  status: string;
  stage?: string;
  position: {
    id: string;
    title: string;
    employer?: { id: string; name: string };
  };
}

interface CandidateInterview {
  id: string;
  title: string;
  type: string;
  scheduledAt: string;
  status: string;
  location?: string | null;
  position?: {
    id: string;
    title: string;
    employer?: { id: string; name: string };
  } | null;
}

interface Candidate {
  id: string;
  name: string;
  email: string;
  phone: string;
  city: string;
  currentTitle: string;
  employmentStatus: string | null;
  hiredAt: string | null;
  employmentEndAt: string | null;
  hiredToEmployerId: string | null;
  placementFeePaid: boolean | null;
  inProcessPositionId: string | null;
  inProcessPositionTitle?: string | null;
  inProcessEmployerName?: string | null;
  inProcessAt: string | null;
  interviewDate: string | null;
  createdAt: string;
  updatedAt: string;
  hiredToEmployer?: { id: string; name: string };
  inProcessPosition?: {
    id: string;
    title: string;
    employer?: { id: string; name: string };
  };
  interviews?: CandidateInterview[];
  applications?: Application[];
  uploadedBy?: { id: string; name: string; email: string };
}

interface Employer {
  id: string;
  name: string;
}

type StatusKey = 'hired' | 'in-process' | 'rejected' | 'ended' | 'new';
type FilterKey = 'all' | StatusKey | 'interviews';

const VALID_FILTERS = new Set<FilterKey>([
  'all',
  'hired',
  'ended',
  'in-process',
  'interviews',
  'rejected',
  'new',
]);

const BULK_STATUS_LABELS: Record<CandidateQuickStatus, string> = {
  EMPLOYED: 'התקבלו',
  IN_PROCESS: 'בתהליך',
  REJECTED: 'לא התקבלו / נדחו',
};

function toIsraelDateTimeInput(value: string | null): string {
  if (!value) return '';
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jerusalem',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(value));
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}T${values.hour}:${values.minute}`;
}

function formatInterviewDate(value: string): string {
  return new Date(value).toLocaleString('he-IL', {
    timeZone: 'Asia/Jerusalem',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatPeriodLabel(period: string, mode: 'month' | 'year'): string {
  if (mode === 'year') return `שנת ${period}`;
  const [year, month] = period.split('-').map(Number);
  if (!year || !month) return period;
  return new Date(year, month - 1, 1).toLocaleDateString('he-IL', {
    month: 'long',
    year: 'numeric',
  });
}

function shiftMonth(period: string, delta: number): string {
  const [year, month] = period.split('-').map(Number);
  const next = new Date(year, (month - 1) + delta, 1);
  return `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}`;
}

const STATUS_META: Record<StatusKey, {
  short: string;
  chip: string;
  number: string;
  ring: string;
  tint: string;
  action: string;
}> = {
  hired: {
    short: 'התקבל',
    chip: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
    number: 'text-emerald-700',
    ring: 'ring-emerald-500',
    tint: 'bg-emerald-50/80',
    action: 'bg-emerald-600 text-white',
  },
  'in-process': {
    short: 'בתהליך',
    chip: 'bg-sky-50 text-sky-700 ring-sky-200',
    number: 'text-sky-700',
    ring: 'ring-sky-500',
    tint: 'bg-sky-50/80',
    action: 'bg-sky-600 text-white',
  },
  rejected: {
    short: 'לא התקבל',
    chip: 'bg-rose-50 text-rose-700 ring-rose-200',
    number: 'text-rose-700',
    ring: 'ring-rose-500',
    tint: 'bg-rose-50/80',
    action: 'bg-rose-600 text-white',
  },
  ended: {
    short: 'ירד מהתקבלו',
    chip: 'bg-amber-50 text-amber-800 ring-amber-200',
    number: 'text-amber-700',
    ring: 'ring-amber-500',
    tint: 'bg-amber-50/80',
    action: 'bg-amber-600 text-white',
  },
  new: {
    short: 'חדש',
    chip: 'bg-slate-100 text-slate-700 ring-slate-200',
    number: 'text-slate-700',
    ring: 'ring-slate-500',
    tint: 'bg-slate-50',
    action: 'bg-slate-700 text-white',
  },
};

export default function MonthlyStatusPage() {
  const { data: session } = useSession();
  const isAdmin = session?.user?.role === 'ADMIN';
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [employers, setEmployers] = useState<Employer[]>([]);
  const [metaSyncMap, setMetaSyncMap] = useState<
    Record<string, { eventName: string; domainLabelHe: string; positionTitle: string | null; wasDroppedFromProcess: boolean }>
  >({});
  const [droppedProcessMap, setDroppedProcessMap] = useState<
    Record<string, { dropReasonHe: string; positionTitle: string | null; domainLabelHe: string }>
  >({});
  const [loading, setLoading] = useState(true);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editData, setEditData] = useState<Record<string, any>>({});
  const [saving, setSaving] = useState(false);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [statusPickerState, setStatusPickerState] = useState<{
    candidate: Candidate;
    targetStatus: 'IN_PROCESS' | 'EMPLOYED';
    pendingEditPayload?: Record<string, unknown>;
  } | null>(null);
  const [paymentSavingId, setPaymentSavingId] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkStatus, setBulkStatus] = useState<CandidateQuickStatus>('EMPLOYED');
  const [bulkConfirming, setBulkConfirming] = useState(false);
  const [bulkSaving, setBulkSaving] = useState(false);
  const [bulkProgress, setBulkProgress] = useState(0);
  const [bulkMessage, setBulkMessage] = useState('');
  const bulkLock = useRef(false);
  const fetchVersion = useRef(0);
  const selectAllRef = useRef<HTMLInputElement>(null);
  const mutationsBusy = bulkSaving || saving || savingId !== null || paymentSavingId !== null;
  const [filter, setFilter] = useState<FilterKey>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [periodMode, setPeriodMode] = useState<'month' | 'year'>('month');
  const [selectedMonth, setSelectedMonth] = useState(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  });
  const [selectedYear, setSelectedYear] = useState(() => String(new Date().getFullYear()));
  const selectedPeriod = periodMode === 'year' ? selectedYear : selectedMonth;
  const yearOptions = Array.from({ length: 8 }, (_, index) => String(new Date().getFullYear() - index));
  const periodLabel = formatPeriodLabel(selectedPeriod, periodMode);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const urlFilter = new URLSearchParams(window.location.search).get('filter') as FilterKey | null;
    if (urlFilter && VALID_FILTERS.has(urlFilter)) {
      setFilter(urlFilter);
    }
  }, []);

  useEffect(() => {
    fetchData();
  }, [selectedPeriod]);

  useEffect(() => {
    setSelectedIds(new Set());
    setBulkConfirming(false);
    setBulkMessage('');
  }, [selectedPeriod, filter, searchQuery]);

  const fetchData = async (options?: { silent?: boolean }) => {
    if (bulkLock.current) return;
    const version = ++fetchVersion.current;
    if (!options?.silent) setLoading(true);
    try {
      const response = await fetch('/api/candidates?period=' + encodeURIComponent(selectedPeriod) + '&limit=5000');
      if (response.ok) {
        const data = await response.json();
        const allCandidates = data.candidates || data || [];
        if (version === fetchVersion.current && !bulkLock.current) {
          setCandidates(allCandidates.filter((c: Candidate) => isStatusPeriodCandidate(c, selectedPeriod)));
        }
      }

      const empResponse = await fetch('/api/employers');
      if (empResponse.ok) {
        const empData = await empResponse.json();
        setEmployers(empData.employers || empData || []);
      }

      // טעינה לא-חוסמת של סימוני סנכרון Meta CAPI והיסטוריית ירידה מתהליך לפי משרה ותחום
      fetch('/api/meta-ads/sync')
        .then((res) => (res.ok ? res.json() : null))
        .then((metaData) => {
          const mem = metaData?.recruitmentMemoryAndCalendar;
          if (!mem) return;
          if (mem.metaSyncByCandidate && typeof mem.metaSyncByCandidate === 'object') {
            setMetaSyncMap(mem.metaSyncByCandidate);
          }
          if (Array.isArray(mem.droppedFromProcess)) {
            const nextDropped: Record<
              string,
              { dropReasonHe: string; positionTitle: string | null; domainLabelHe: string }
            > = {};
            for (const item of mem.droppedFromProcess) {
              if (item?.candidateId && !nextDropped[item.candidateId]) {
                nextDropped[item.candidateId] = {
                  dropReasonHe: String(item.dropReasonHe || 'היה בתהליך וירד'),
                  positionTitle: item.positionTitle || null,
                  domainLabelHe: String(item.domainLabelHe || ''),
                };
              }
            }
            setDroppedProcessMap(nextDropped);
          }
        })
        .catch(() => {});
    } catch (error) {
      console.error('Error fetching data:', error);
    } finally {
      if (version === fetchVersion.current) setLoading(false);
    }
  };

  const getStatus = (candidate: Candidate): StatusKey => {
    if (candidate.employmentStatus === 'ENDED') return 'ended';
    if (candidate.hiredAt || candidate.employmentStatus === 'EMPLOYED') return 'hired';
    if (candidate.employmentStatus === 'REJECTED') return 'rejected';
    if (candidate.employmentStatus === 'IN_PROCESS' || candidate.inProcessPositionId) return 'in-process';
    return 'new';
  };

  const getPendingInterviewInfo = (
    candidate: Candidate
  ): { scheduledAt: string; state: 'today' | 'upcoming' | 'awaiting_result' } | null => {
    const status = getStatus(candidate);
    if (status === 'hired' || status === 'rejected' || status === 'ended') return null;

    const rawDates: Date[] = [];
    if (candidate.interviewDate) {
      const parsed = new Date(candidate.interviewDate);
      if (!Number.isNaN(parsed.getTime())) rawDates.push(parsed);
    }
    for (const iv of candidate.interviews || []) {
      if (iv.status && iv.status !== 'SCHEDULED') continue;
      const parsed = new Date(iv.scheduledAt);
      if (!Number.isNaN(parsed.getTime())) rawDates.push(parsed);
    }
    if (rawDates.length === 0) return null;

    const now = new Date();
    const ilFmt = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Jerusalem',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    const todayKey = ilFmt.format(now);
    const thirtyDaysAgoMs = now.getTime() - 30 * 86_400_000;

    const candidatesWithState = rawDates
      .filter((d) => d.getTime() >= thirtyDaysAgoMs)
      .map((d) => {
        const key = ilFmt.format(d);
        const state: 'today' | 'upcoming' | 'awaiting_result' =
          key === todayKey ? 'today' : key > todayKey ? 'upcoming' : 'awaiting_result';
        return { date: d, state };
      });

    if (candidatesWithState.length === 0) return null;

    const rank = { today: 0, upcoming: 1, awaiting_result: 2 } as const;
    candidatesWithState.sort((a, b) => {
      if (rank[a.state] !== rank[b.state]) return rank[a.state] - rank[b.state];
      return a.state === 'awaiting_result'
        ? b.date.getTime() - a.date.getTime()
        : a.date.getTime() - b.date.getTime();
    });

    return {
      scheduledAt: candidatesWithState[0].date.toISOString(),
      state: candidatesWithState[0].state,
    };
  };

  const startEdit = (candidate: Candidate) => {
    if (bulkLock.current) return;
    setBulkConfirming(false);
    setEditingId(candidate.id);
    setEditData({
      [candidate.id]: {
        name: candidate.name,
        phone: candidate.phone,
        email: candidate.email,
        city: candidate.city,
        employmentStatus: candidate.employmentStatus,
        hiredToEmployerId: candidate.hiredToEmployerId,
        hiredAt: candidate.hiredAt ? candidate.hiredAt.split('T')[0] : '',
        interviewDate: toIsraelDateTimeInput(candidate.interviewDate),
      },
    });
  };

  const patchEdit = (candidateId: string, patch: Record<string, string>) => {
    setEditData({
      ...editData,
      [candidateId]: { ...editData[candidateId], ...patch },
    });
  };

  const saveEdit = async (candidateId: string) => {
    const current = candidates.find(c => c.id === candidateId);
    const data = editData[candidateId];
    if (!current || !data) return;

    const updatePayload: any = {
      name: data.name,
      phone: data.phone,
      email: data.email,
      city: data.city,
      employmentStatus: data.employmentStatus,
    };

    if (data.employmentStatus === 'EMPLOYED') {
      if (data.hiredAt) updatePayload.hiredAt = data.hiredAt;
      if (data.hiredToEmployerId) updatePayload.hiredToEmployerId = data.hiredToEmployerId;
    } else if (data.employmentStatus === 'REJECTED') {
      updatePayload.hiredAt = null;
      updatePayload.hiredToEmployerId = null;
      updatePayload.inProcessPositionId = null;
      updatePayload.inProcessAt = null;
    } else if (data.employmentStatus === 'IN_PROCESS' || !data.employmentStatus) {
      updatePayload.hiredAt = null;
      updatePayload.hiredToEmployerId = null;
    }

    updatePayload.interviewDate = data.interviewDate
      ? new Date(data.interviewDate).toISOString()
      : null;

    // חובה לסמן לאיזו משרה כשעוברים ל"בתהליך" או "התקבל" (או כשאין משרה משויכת)
    const needsPositionPick =
      (data.employmentStatus === 'IN_PROCESS' || data.employmentStatus === 'EMPLOYED') &&
      (data.employmentStatus !== current.employmentStatus || !current.inProcessPositionId);

    if (needsPositionPick) {
      setStatusPickerState({
        candidate: current,
        targetStatus: data.employmentStatus as 'IN_PROCESS' | 'EMPLOYED',
        pendingEditPayload: updatePayload,
      });
      return;
    }

    setSaving(true);
    try {
      const response = await fetch(`/api/candidates/${candidateId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updatePayload),
      });

      if (response.ok) {
        setEditingId(null);
        setCandidates(list => list.map(candidate => (
          candidate.id === candidateId ? { ...candidate, ...updatePayload } : candidate
        )));
        void fetchData({ silent: true });
      }
    } catch (error) {
      console.error('Error saving:', error);
    } finally {
      setSaving(false);
    }
  };

  const handleStatusPositionConfirm = async (selection: StatusPositionSelection) => {
    if (!statusPickerState) return;
    const { candidate, targetStatus, pendingEditPayload } = statusPickerState;
    const basePayload = pendingEditPayload
      ? { ...pendingEditPayload }
      : buildCandidateStatusPayload(candidate, targetStatus);

    const requestBody: Record<string, unknown> = {
      ...basePayload,
      employmentStatus: targetStatus,
    };

    if (selection.mode === 'existing') {
      requestBody.statusPositionId = selection.positionId;
      if (selection.allowInactivePosition) {
        requestBody.allowInactivePosition = true;
      }
    } else {
      requestBody.newStatusPosition = {
        title: selection.title,
        location: selection.location || undefined,
        employerId: selection.employerId || undefined,
        active: selection.active,
      };
    }

    setSavingId(candidate.id);
    setSaving(true);
    try {
      const res = await fetch(`/api/candidates/${candidate.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(requestBody),
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        alert(errData.error || 'שמירת הסטטוס והמשרה נכשלה');
        return;
      }
      setStatusPickerState(null);
      setEditingId(null);
      await fetchData({ silent: true });
    } catch (error) {
      console.error('Error updating status with position:', error);
    } finally {
      setSavingId(null);
      setSaving(false);
    }
  };

  const quickStatusUpdate = async (candidateId: string, newStatus: CandidateQuickStatus) => {
    if (bulkLock.current) return;
    const current = candidates.find(c => c.id === candidateId);
    if (!current) return;

    // חובה לבחור לאיזו משרה כשמסמנים "בתהליך" או "התקבל" (כולל אפשרות להוסיף משרה חדשה/לא רלוונטית)
    if (newStatus === 'IN_PROCESS' || newStatus === 'EMPLOYED') {
      setStatusPickerState({
        candidate: current,
        targetStatus: newStatus,
      });
      return;
    }

    const previous = candidates;
    const updatePayload = buildCandidateStatusPayload(current, newStatus);

    setSavingId(candidateId);
    setCandidates(list => list.map(candidate => (
      candidate.id === candidateId ? { ...candidate, ...updatePayload } : candidate
    )));

    try {
      const res = await fetch(`/api/candidates/${candidateId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updatePayload),
      });

      if (!res.ok) {
        setCandidates(previous);
        return;
      }
      void fetchData({ silent: true });
    } catch (error) {
      console.error('Error updating status:', error);
      setCandidates(previous);
    } finally {
      setSavingId(null);
    }
  };

  const markPlacementFee = async (candidateId: string, paid: boolean | null) => {
    if (!isAdmin || bulkLock.current) return;
    const previous = candidates;
    setPaymentSavingId(candidateId);
    setCandidates(current => current.map(candidate => (
      candidate.id === candidateId ? { ...candidate, placementFeePaid: paid } : candidate
    )));
    try {
      const response = await fetch(`/api/candidates/${candidateId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ placementFeePaid: paid }),
      });
      if (!response.ok) setCandidates(previous);
    } catch (error) {
      console.error('Error saving payment status:', error);
      setCandidates(previous);
    } finally {
      setPaymentSavingId(null);
    }
  };

  const filteredCandidates = useMemo(() => {
    const list = candidates.filter(c => {
      const status = getStatus(c);
      const matchesFilter =
        filter === 'all'
          ? true
          : filter === 'interviews'
            ? getPendingInterviewInfo(c) !== null
            : status === filter;
      const query = searchQuery.toLowerCase();
      const matchesSearch = !searchQuery ||
        c.name?.toLowerCase().includes(query) ||
        c.phone?.includes(searchQuery) ||
        c.email?.toLowerCase().includes(query);
      return matchesFilter && matchesSearch;
    });

    if (filter === 'interviews') {
      const rank = { today: 0, upcoming: 1, awaiting_result: 2 } as const;
      return [...list].sort((a, b) => {
        const ia = getPendingInterviewInfo(a);
        const ib = getPendingInterviewInfo(b);
        if (!ia || !ib) return 0;
        if (rank[ia.state] !== rank[ib.state]) return rank[ia.state] - rank[ib.state];
        return ia.state === 'awaiting_result'
          ? new Date(ib.scheduledAt).getTime() - new Date(ia.scheduledAt).getTime()
          : new Date(ia.scheduledAt).getTime() - new Date(ib.scheduledAt).getTime();
      });
    }

    return list;
  }, [candidates, filter, searchQuery]);

  const selectedCandidates = filteredCandidates.filter(candidate => selectedIds.has(candidate.id));
  const allSelected = filteredCandidates.length > 0 && selectedCandidates.length === filteredCandidates.length;

  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate = selectedCandidates.length > 0 && !allSelected;
    }
  }, [selectedCandidates.length, allSelected]);

  const toggleCandidateSelection = (id: string) => {
    if (bulkLock.current) return;
    setBulkConfirming(false);
    setSelectedIds(current => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const bulkStatusUpdate = async () => {
    if (bulkLock.current || mutationsBusy || editingId || selectedCandidates.length === 0) return;
    bulkLock.current = true;
    fetchVersion.current++;
    const originals = new Map(selectedCandidates.map(candidate => [candidate.id, candidate]));
    const now = new Date().toISOString();
    const payloads = new Map(selectedCandidates.map(candidate => [
      candidate.id, buildCandidateStatusPayload(candidate, bulkStatus, now),
    ]));
    setBulkSaving(true);
    setBulkConfirming(false);
    setBulkProgress(0);
    setBulkMessage('');
    setCandidates(current => current.map(candidate => {
      const payload = payloads.get(candidate.id);
      return payload ? { ...candidate, ...payload } : candidate;
    }));

    try {
      const result = await updateCandidateStatusBatch([...originals.keys()], async id => {
        const response = await fetch(`/api/candidates/${id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payloads.get(id)),
        });
        return response.ok;
      }, setBulkProgress);
      const failures = new Set(result.failed);
      setCandidates(current => current.map(candidate => (
        failures.has(candidate.id) ? originals.get(candidate.id)! : candidate
      )));
      setSelectedIds(failures);
      setBulkMessage(result.failed.length > 0
        ? `${result.succeeded.length} מועמדים עודכנו. ${result.failed.length} לא נשמרו ונשארו מסומנים לניסיון חוזר.`
        : `הסטטוס עודכן ל״${BULK_STATUS_LABELS[bulkStatus]}״ עבור ${result.succeeded.length} מועמדים.`);
    } catch {
      setCandidates(current => current.map(candidate => originals.get(candidate.id) || candidate));
      setBulkMessage('העדכון לא הושלם. המועמדים נשארו מסומנים; ניתן לנסות שוב.');
    } finally {
      bulkLock.current = false;
      setBulkSaving(false);
    }
  };

  const stats = useMemo(() => {
    const endedCandidates = candidates.filter(c => getStatus(c) === 'ended');
    const hiredAndEndedInPeriod = endedCandidates.filter(c =>
      Boolean(c.hiredAt && isStatusPeriodCandidate({ hiredAt: c.hiredAt }, selectedPeriod))
    ).length;
    const pendingInterviewItems = candidates
      .map(c => getPendingInterviewInfo(c))
      .filter((info): info is NonNullable<typeof info> => info !== null);

    return {
      total: candidates.length,
      hired: candidates.filter(c => getStatus(c) === 'hired').length,
      inProcess: candidates.filter(c => getStatus(c) === 'in-process').length,
      pendingInterviews: pendingInterviewItems.length,
      interviewsToday: pendingInterviewItems.filter(i => i.state === 'today').length,
      interviewsAwaiting: pendingInterviewItems.filter(i => i.state === 'awaiting_result').length,
      rejected: candidates.filter(c => getStatus(c) === 'rejected').length,
      ended: endedCandidates.length,
      hiredAndEndedInPeriod,
      new: candidates.filter(c => getStatus(c) === 'new').length,
    };
  }, [candidates, selectedPeriod]);

  const conversion = stats.total > 0 ? Math.round((stats.hired / stats.total) * 100) : null;
  const filterLabel =
    filter === 'all'
      ? 'כל הסטטוסים'
      : filter === 'interviews'
        ? 'ראיונות עבודה שממתינים'
        : STATUS_META[filter].short;

  const metricCards: Array<{
    key: FilterKey;
    label: string;
    value: number;
    hint: string;
    icon: typeof Users;
    accent: string;
    ring: string;
    tint: string;
  }> = [
    { key: 'all', label: 'בצינור', value: stats.total, hint: 'בתקופה שנבחרה', icon: Users, accent: 'text-indigo-700', ring: 'ring-indigo-500', tint: 'bg-indigo-50/80' },
    { key: 'hired', label: 'התקבלו', value: stats.hired, hint: conversion === null ? 'אין בסיס להמרה' : `${conversion}% המרה`, icon: CheckCircle, accent: STATUS_META.hired.number, ring: STATUS_META.hired.ring, tint: STATUS_META.hired.tint },
    { key: 'ended', label: 'ירדו מהתקבלו', value: stats.ended, hint: `התקבלו בתקופה וירדו: ${stats.hiredAndEndedInPeriod}`, icon: XCircle, accent: STATUS_META.ended.number, ring: STATUS_META.ended.ring, tint: STATUS_META.ended.tint },
    { key: 'in-process', label: 'בתהליך', value: stats.inProcess, hint: 'ממתינים להחלטה', icon: Clock, accent: STATUS_META['in-process'].number, ring: STATUS_META['in-process'].ring, tint: STATUS_META['in-process'].tint },
    {
      key: 'interviews',
      label: 'ראיונות ממתינים',
      value: stats.pendingInterviews,
      hint:
        stats.interviewsToday > 0
          ? `${stats.interviewsToday} ראיונות היום`
          : stats.interviewsAwaiting > 0
            ? `${stats.interviewsAwaiting} ממתינים לתוצאה`
            : 'מתואמים בתקופה',
      icon: Calendar,
      accent: 'text-violet-700',
      ring: 'ring-violet-500',
      tint: 'bg-violet-50/80',
    },
    { key: 'rejected', label: 'לא התקבלו', value: stats.rejected, hint: 'נסגרו בלי קבלה', icon: XCircle, accent: STATUS_META.rejected.number, ring: STATUS_META.rejected.ring, tint: STATUS_META.rejected.tint },
    { key: 'new', label: 'חדשים', value: stats.new, hint: 'עדיין בלי סטטוס', icon: Sparkles, accent: STATUS_META.new.number, ring: STATUS_META.new.ring, tint: STATUS_META.new.tint },
  ];

  return (
    <div className="min-h-full p-4 md:p-6">
      <div className="mx-auto max-w-6xl space-y-5">
        <fieldset disabled={bulkSaving} className="min-w-0 space-y-5">
        <header className="overflow-hidden rounded-3xl border border-slate-200 bg-white text-slate-900">
          <div className="flex flex-col gap-5 p-5 md:flex-row md:items-end md:justify-between md:p-7">
            <div className="space-y-2">
              <p className="text-xs font-medium tracking-[0.18em] text-slate-500">PIPELINE</p>
              <h1 className="text-2xl font-semibold tracking-tight md:text-3xl">סטטוס גיוס</h1>
              <p className="max-w-xl text-sm text-slate-600">
                {periodLabel}. המספרים נספרים לפי תאריך העלאה, כניסה לתהליך או קבלה.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="flex rounded-full bg-slate-100 p-1" role="group" aria-label="תקופת מעקב">
                {(['month', 'year'] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setPeriodMode(mode)}
                    aria-pressed={periodMode === mode}
                    className={`h-9 rounded-full px-4 text-sm transition ${periodMode === mode ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}
                  >
                    {mode === 'month' ? 'חודש' : 'שנה'}
                  </button>
                ))}
              </div>

              {periodMode === 'year' ? (
                <label className="flex h-11 items-center gap-2 rounded-full bg-slate-100 px-3 text-sm">
                  <span className="text-slate-500">שנה</span>
                  <select
                    value={selectedYear}
                    onChange={(e) => setSelectedYear(e.target.value)}
                    className="bg-transparent font-medium text-slate-900 outline-none"
                    aria-label="בחירת שנה"
                  >
                    {yearOptions.map((year) => (
                      <option key={year} value={year} className="text-slate-950">{year}</option>
                    ))}
                  </select>
                </label>
              ) : (
                <div className="flex h-11 items-center rounded-full bg-slate-100 px-1">
                  <button type="button" className="grid h-9 w-9 place-items-center rounded-full hover:bg-slate-200" aria-label="חודש קודם" onClick={() => setSelectedMonth(shiftMonth(selectedMonth, -1))}>
                    <ChevronRight className="h-4 w-4" />
                  </button>
                  <label className="relative min-w-36 px-2 text-center text-sm font-medium">
                    {formatPeriodLabel(selectedMonth, 'month')}
                    <input
                      type="month"
                      value={selectedMonth}
                      onChange={(e) => e.target.value && setSelectedMonth(e.target.value)}
                      className="absolute inset-0 cursor-pointer opacity-0"
                      aria-label="בחירת חודש"
                    />
                  </label>
                  <button type="button" className="grid h-9 w-9 place-items-center rounded-full hover:bg-slate-200" aria-label="חודש הבא" onClick={() => setSelectedMonth(shiftMonth(selectedMonth, 1))}>
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                </div>
              )}

              <Button variant="secondary" onClick={() => { void fetchData(); }} disabled={loading || mutationsBusy || bulkConfirming} className="h-11 rounded-full bg-slate-900 text-white hover:bg-slate-800">
                <RefreshCw className={loading ? 'animate-spin' : ''} />
                רענון
              </Button>
            </div>
          </div>
          <div className="grid grid-cols-3 border-t border-slate-200 text-center text-xs text-slate-500">
            <div className="px-4 py-3">
              <span className="block text-lg font-semibold tabular-nums text-slate-900">{stats.total}</span>
              רשומות
            </div>
            <div className="border-x border-slate-200 px-4 py-3">
              <span className="block text-lg font-semibold tabular-nums text-slate-900">{conversion === null ? '—' : `${conversion}%`}</span>
              המרה לקבלה
            </div>
            <div className="px-4 py-3">
              <span className="block text-lg font-semibold text-slate-900">{periodMode === 'year' ? '12 חודשים' : 'חודש אחד'}</span>
              חלון זמן
            </div>
          </div>
        </header>

        <section className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7" aria-label="סינון לפי סטטוס">
          {metricCards.map((metric) => {
            const Icon = metric.icon;
            const selected = filter === metric.key;
            return (
              <button
                key={metric.key}
                type="button"
                onClick={() => setFilter(metric.key)}
                aria-pressed={selected}
                className={`rounded-2xl border border-slate-200 p-4 text-right transition hover:-translate-y-0.5 ${selected ? `ring-2 ${metric.ring} ${metric.tint}` : 'bg-white'}`}
              >
                <span className="flex items-center justify-between">
                  <span className="text-sm text-slate-500">{metric.label}</span>
                  <Icon className={`h-4 w-4 ${metric.accent}`} />
                </span>
                <span className={`mt-3 block text-3xl font-semibold tabular-nums ${metric.accent}`}>{metric.value}</span>
                <span className="mt-1 block text-xs text-slate-400">{metric.hint}</span>
              </button>
            );
          })}
        </section>
        </fieldset>

        <Card className="overflow-hidden rounded-3xl border-slate-200 bg-white shadow-none">
          <div className="flex flex-col gap-3 border-b border-slate-100 p-4 md:flex-row md:items-center md:justify-between md:px-5">
            <div>
              <h2 className="flex items-center gap-2 text-base font-semibold text-slate-950">
                <Target className="h-4 w-4 text-indigo-600" />
                מועמדים
                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium tabular-nums text-slate-600">{filteredCandidates.length}</span>
              </h2>
              <p className="mt-1 text-xs text-slate-500">{filterLabel} · {periodLabel}</p>
            </div>
            <div className="relative w-full md:w-80">
              <Search className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <Input
                placeholder="שם, טלפון או אימייל"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                disabled={bulkSaving}
                className="h-10 rounded-full border-slate-200 bg-slate-50 pr-9"
                aria-label="חיפוש מועמדים"
              />
            </div>
          </div>

          <div className="space-y-3 border-b border-slate-100 p-4 md:px-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <label className="inline-flex min-h-11 cursor-pointer items-center gap-3 text-sm text-slate-700">
                <input
                  ref={selectAllRef}
                  type="checkbox"
                  checked={allSelected}
                  disabled={loading || mutationsBusy || editingId !== null || filteredCandidates.length === 0}
                  onChange={() => {
                    setBulkConfirming(false);
                    setSelectedIds(allSelected ? new Set() : new Set(filteredCandidates.map(candidate => candidate.id)));
                  }}
                  className="h-5 w-5 accent-[var(--t22-teal)] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--t22-teal)]"
                />
                בחר את כל המוצגים
              </label>
              <span className="text-sm tabular-nums text-slate-500">
                {bulkSaving ? `מעדכן: ${bulkProgress} מתוך ${selectedIds.size}` : `${selectedCandidates.length} מסומנים`}
              </span>
            </div>
            {(selectedCandidates.length > 0 || bulkSaving) && (
              <div className="flex flex-wrap items-center gap-3 rounded-2xl bg-slate-50 p-4">
                <label className="flex items-center gap-2 text-sm font-semibold text-slate-700">
                  סטטוס לכולם
                  <select
                    aria-label="סטטוס למועמדים המסומנים"
                    value={bulkStatus}
                    disabled={mutationsBusy || bulkConfirming || editingId !== null}
                    onChange={event => setBulkStatus(event.target.value as CandidateQuickStatus)}
                    className="h-11 rounded-lg border border-slate-200 bg-white px-3 text-base focus-visible:outline-2 focus-visible:outline-[var(--t22-teal)]"
                  >
                    {Object.entries(BULK_STATUS_LABELS).map(([value, label]) => (
                      <option key={value} value={value}>{label}</option>
                    ))}
                  </select>
                </label>
                {!bulkConfirming && (
                  <Button
                    onClick={() => setBulkConfirming(true)}
                    disabled={loading || mutationsBusy || editingId !== null}
                    className="h-11 rounded-xl"
                  >
                    {bulkSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                    {bulkSaving ? 'שומר את הבחירה' : `עדכון ${selectedCandidates.length} מועמדים`}
                  </Button>
                )}
                <Button variant="outline" className="h-11 rounded-xl" disabled={bulkSaving} onClick={() => {
                  setSelectedIds(new Set());
                  setBulkConfirming(false);
                }}>נקה בחירה</Button>
                {bulkConfirming && (
                  <div className="flex w-full flex-wrap items-center gap-3" role="group" aria-label="אישור עדכון מרובה">
                    <p className="text-sm text-slate-700">לעדכן {selectedCandidates.length} מועמדים ל״{BULK_STATUS_LABELS[bulkStatus]}״?</p>
                    <Button className="h-11 rounded-xl" onClick={() => { void bulkStatusUpdate(); }}>אישור עדכון לכולם</Button>
                    <Button variant="outline" className="h-11 rounded-xl" onClick={() => setBulkConfirming(false)}>ביטול</Button>
                  </div>
                )}
              </div>
            )}
            <p role="status" aria-live="polite" className="text-sm text-slate-700">
              {bulkMessage || (bulkSaving ? 'הסטטוסים מוצגים מיד; השמירה מתבצעת בקבוצות של עד 10 מועמדים.' : 'הבחירה חלה רק על הרשימה המוצגת בחודש או בשנה שנבחרו.')}
            </p>
          </div>

          <CardContent className="p-3 md:p-4">
            {loading ? (
              <div className="flex flex-col items-center justify-center gap-3 py-20 text-slate-400">
                <Loader2 className="h-6 w-6 animate-spin" />
                <p className="text-sm">טוען את {periodLabel}</p>
              </div>
            ) : filteredCandidates.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-200 py-16 text-center">
                <Users className="mx-auto h-8 w-8 text-slate-300" />
                <p className="mt-3 font-medium text-slate-700">אין מועמדים בחתך הזה</p>
                <p className="mt-1 text-sm text-slate-400">{periodLabel} · {filterLabel}</p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {filteredCandidates.map((candidate) => {
                  const status = getStatus(candidate);
                  const meta = STATUS_META[status];
                  const isEditing = editingId === candidate.id;
                  const initial = candidate.name?.trim()?.charAt(0) || 'מ';

                  return (
                    <article
                      key={candidate.id}
                      className={`rounded-2xl border p-4 transition ${isEditing ? 'border-amber-200 bg-amber-50/70' : selectedIds.has(candidate.id) ? 'border-[var(--t22-teal)] bg-white ring-1 ring-[var(--t22-teal)]' : 'border-slate-100 bg-white hover:border-slate-200'}`}
                    >
                      {isEditing ? (
                        <EditPanel
                          candidate={candidate}
                          employers={employers}
                          data={editData[candidate.id]}
                          saving={saving}
                          onChange={(patch) => patchEdit(candidate.id, patch)}
                          onCancel={() => setEditingId(null)}
                          onSave={() => saveEdit(candidate.id)}
                        />
                      ) : (
                        <div className="flex flex-col gap-3">
                          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                            <div className="flex min-w-0 gap-3">
                              <label className="inline-flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center">
                                <input
                                  type="checkbox"
                                  aria-label={`בחר את ${candidate.name}`}
                                  checked={selectedIds.has(candidate.id)}
                                  disabled={mutationsBusy || editingId !== null}
                                  onChange={() => toggleCandidateSelection(candidate.id)}
                                  className="h-5 w-5 accent-[var(--t22-teal)] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--t22-teal)]"
                                />
                              </label>
                              <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-2xl text-sm font-semibold ring-1 ring-inset ${meta.chip}`}>
                                {initial}
                              </span>
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-2">
                                  <Link href={`/dashboard/candidates/${candidate.id}`} className="font-semibold text-slate-950 hover:text-indigo-700">
                                    {candidate.name}
                                  </Link>
                                  <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${meta.chip}`}>
                                    {meta.short}
                                  </span>
                                </div>
                                <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-slate-500">
                                  {candidate.phone && <span className="inline-flex items-center gap-1"><Phone className="h-3.5 w-3.5" />{candidate.phone}</span>}
                                  {candidate.city && <span className="inline-flex items-center gap-1"><MapPin className="h-3.5 w-3.5" />{candidate.city}</span>}
                                  {candidate.uploadedBy && <span className="inline-flex items-center gap-1"><User className="h-3.5 w-3.5" />הועלה ע״י {candidate.uploadedBy.name}</span>}
                                </div>
                                <PlacementTags candidate={candidate} />
                              </div>
                            </div>

                            <div className="flex shrink-0 items-center gap-1 self-end sm:self-start">
                              <QuickAction label="סמן בתהליך" active={status === 'in-process'} activeClass={STATUS_META['in-process'].action} disabled={mutationsBusy || bulkConfirming} onClick={() => quickStatusUpdate(candidate.id, 'IN_PROCESS')}>
                                <Clock className="h-3.5 w-3.5" />
                              </QuickAction>
                              <QuickAction label="סמן התקבל" active={status === 'hired'} activeClass={STATUS_META.hired.action} disabled={mutationsBusy || bulkConfirming} onClick={() => quickStatusUpdate(candidate.id, 'EMPLOYED')}>
                                <CheckCircle className="h-3.5 w-3.5" />
                              </QuickAction>
                              <QuickAction label="סמן לא התקבל" active={status === 'rejected'} activeClass={STATUS_META.rejected.action} disabled={mutationsBusy || bulkConfirming} onClick={() => quickStatusUpdate(candidate.id, 'REJECTED')}>
                                <XCircle className="h-3.5 w-3.5" />
                              </QuickAction>
                              <Button size="sm" variant="outline" disabled={mutationsBusy || bulkConfirming} onClick={() => startEdit(candidate)} className="h-8 rounded-full px-3" aria-label={`עריכת ${candidate.name}`}>
                                <Edit3 className="h-3.5 w-3.5" />
                                עריכה
                              </Button>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3 text-xs text-slate-500">
                            <DatePill icon={<Calendar className="h-3 w-3" />} label={`עלה ${formatDateHe(candidate.createdAt)}`} />
                            {candidate.hiredAt && <DatePill tone="emerald" icon={<CheckCircle className="h-3 w-3" />} label={`התקבל ${formatDateHe(candidate.hiredAt)}`} />}
                            {candidate.employmentEndAt && <DatePill tone="amber" icon={<XCircle className="h-3 w-3" />} label={`ירד מהתקבלו ${formatDateHe(candidate.employmentEndAt)}`} />}
                            {isAdmin && status === 'hired' && (
                              <PaymentMark
                                paid={candidate.placementFeePaid}
                                saving={mutationsBusy || bulkConfirming}
                                onChange={(paid) => markPlacementFee(candidate.id, paid)}
                              />
                            )}
                            {candidate.inProcessAt && <DatePill tone="sky" icon={<Clock className="h-3 w-3" />} label={`נכנס לתהליך ${formatDateHe(candidate.inProcessAt)}`} />}
                            {(() => {
                              const pendingIv = getPendingInterviewInfo(candidate);
                              const displayDate = pendingIv?.scheduledAt || candidate.interviewDate;
                              if (!displayDate) return null;
                              const labelPrefix =
                                pendingIv?.state === 'today'
                                  ? 'ראיון היום'
                                  : pendingIv?.state === 'awaiting_result'
                                    ? 'ראיון ממתין לתוצאה'
                                    : 'ראיון';
                              return (
                                <DatePill
                                  tone={pendingIv?.state === 'awaiting_result' ? 'amber' : 'violet'}
                                  icon={<Calendar className="h-3 w-3" />}
                                  label={`${labelPrefix} ${formatInterviewDate(displayDate)}`}
                                />
                              );
                            })()}
                            {(() => {
                              const droppedInfo = droppedProcessMap[candidate.id];
                              const wasInProcessAndDropped =
                                status !== 'in-process' &&
                                status !== 'hired' &&
                                (Boolean(candidate.inProcessAt) || Boolean(droppedInfo));
                              if (!wasInProcessAndDropped) return null;
                              const roleSuffix = droppedInfo?.positionTitle
                                ? ` · ${droppedInfo.positionTitle}`
                                : droppedInfo?.domainLabelHe
                                  ? ` · ${droppedInfo.domainLabelHe}`
                                  : '';
                              return (
                                <DatePill
                                  tone="amber"
                                  icon={<XCircle className="h-3 w-3" />}
                                  label={`היה בתהליך וירד${roleSuffix}`}
                                />
                              );
                            })()}
                            {(() => {
                              const metaInfo = metaSyncMap[candidate.id];
                              if (!metaInfo) return null;
                              const eventHe =
                                metaInfo.eventName === 'Purchase'
                                  ? 'השמה (Purchase)'
                                  : metaInfo.eventName === 'Schedule'
                                    ? 'ראיון (Schedule)'
                                    : metaInfo.eventName;
                              const domainPart = metaInfo.domainLabelHe ? ` · ${metaInfo.domainLabelHe}` : '';
                              return (
                                <DatePill
                                  tone={metaInfo.eventName === 'Purchase' ? 'emerald' : 'sky'}
                                  icon={<Sparkles className="h-3 w-3" />}
                                  label={`Meta: ${eventHe}${domainPart}`}
                                />
                              );
                            })()}
                            {status === 'in-process' && !candidate.interviewDate && (
                              <button type="button" disabled={mutationsBusy || bulkConfirming} onClick={() => startEdit(candidate)} className="rounded-full px-2.5 py-1 font-medium text-violet-700 hover:bg-violet-50">
                                קביעת ראיון
                              </button>
                            )}
                          </div>
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
      <StatusPositionPickerModal
        open={Boolean(statusPickerState)}
        targetStatus={statusPickerState?.targetStatus || 'IN_PROCESS'}
        candidateName={statusPickerState?.candidate.name || ''}
        defaultPositionId={statusPickerState?.candidate.inProcessPositionId || statusPickerState?.candidate.applications?.[0]?.position?.id || null}
        employers={employers}
        saving={saving || savingId !== null}
        onClose={() => setStatusPickerState(null)}
        onConfirm={handleStatusPositionConfirm}
      />
    </div>
  );
}

function QuickAction({
  label, active, activeClass, disabled, onClick, children,
}: {
  label: string;
  active: boolean;
  activeClass: string;
  disabled: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
      className={`grid h-8 w-8 place-items-center rounded-full transition disabled:opacity-50 ${active ? activeClass : 'text-slate-500 hover:bg-slate-100'}`}
    >
      {children}
    </button>
  );
}

function PaymentMark({
  paid, saving, onChange,
}: {
  paid: boolean | null;
  saving: boolean;
  onChange: (paid: boolean | null) => void;
}) {
  const options: Array<{ value: boolean; label: string; active: string }> = [
    { value: true, label: 'שולם', active: 'bg-emerald-600 text-white' },
    { value: false, label: 'לא שולם', active: 'bg-amber-500 text-white' },
  ];

  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-white px-1 py-1 ring-1 ring-slate-200" role="group" aria-label="סטטוס תשלום">
      <Banknote className="ms-1 h-3.5 w-3.5 text-slate-400" />
      {options.map((option) => {
        const selected = paid === option.value;
        return (
          <button
            key={option.label}
            type="button"
            aria-pressed={selected}
            disabled={saving}
            onClick={() => onChange(selected ? null : option.value)}
            className={`inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-xs font-medium transition disabled:opacity-50 ${selected ? option.active : 'text-slate-600 hover:bg-slate-100'}`}
          >
            <span className={`grid h-3.5 w-3.5 place-items-center rounded-[4px] border text-[10px] ${selected ? 'border-white/70' : 'border-slate-300'}`}>
              {selected ? 'V' : ''}
            </span>
            {option.label}
          </button>
        );
      })}
    </span>
  );
}

function DatePill({ icon, label, tone = 'slate' }: { icon: ReactNode; label: string; tone?: 'slate' | 'emerald' | 'sky' | 'violet' | 'amber' }) {
  const tones = {
    slate: 'bg-slate-50 text-slate-600',
    emerald: 'bg-emerald-50 text-emerald-700',
    sky: 'bg-sky-50 text-sky-700',
    violet: 'bg-violet-50 text-violet-700',
    amber: 'bg-amber-50 text-amber-800',
  };
  return <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 ${tones[tone]}`}>{icon}{label}</span>;
}

function PlacementTags({ candidate }: { candidate: Candidate }) {
  const inProcessApps = candidate.applications?.filter(
    app => app.status === 'IN_PROCESS' || app.stage === 'IN_PROCESS'
  ) || [];

  if (candidate.hiredToEmployer) {
    return (
      <p className="mt-2 inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700">
        <Building2 className="h-3 w-3" />
        התקבל ל{candidate.hiredToEmployer.name}
      </p>
    );
  }

  if (inProcessApps.length > 0) {
    return (
      <div className="mt-2 flex flex-wrap gap-1.5">
        {inProcessApps.map((app) => (
          <span key={app.id} className="inline-flex items-center gap-1 rounded-full bg-sky-50 px-2.5 py-1 text-xs font-medium text-sky-700">
            <Target className="h-3 w-3" />
            {app.position.title}
            {app.position.employer && <span className="text-sky-500">· {app.position.employer.name}</span>}
          </span>
        ))}
      </div>
    );
  }

  if (candidate.inProcessPosition) {
    return (
      <p className="mt-2 inline-flex items-center gap-1 rounded-full bg-sky-50 px-2.5 py-1 text-xs font-medium text-sky-700">
        <Target className="h-3 w-3" />
        {candidate.inProcessPosition.title}
        {candidate.inProcessPosition.employer && <span className="text-sky-500">· {candidate.inProcessPosition.employer.name}</span>}
      </p>
    );
  }

  if (candidate.inProcessPositionTitle) {
    return (
      <p className="mt-2 inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-800 ring-1 ring-inset ring-amber-200">
        <Target className="h-3 w-3" />
        {candidate.inProcessPositionTitle}
        <span className="text-amber-600">· המשרה נמחקה</span>
      </p>
    );
  }

  return null;
}

function EditPanel({
  candidate, employers, data, saving, onChange, onCancel, onSave,
}: {
  candidate: Candidate;
  employers: Employer[];
  data: Record<string, string>;
  saving: boolean;
  onChange: (patch: Record<string, string>) => void;
  onCancel: () => void;
  onSave: () => void;
}) {
  const field = 'space-y-1';
  const label = 'text-xs font-medium text-slate-500';
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm font-semibold text-slate-900">עריכת {candidate.name}</p>
        <span className="text-xs text-amber-700">השינויים נשמרים רק אחרי אישור</span>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className={field}><span className={label}>שם</span><Input value={data?.name || ''} onChange={(e) => onChange({ name: e.target.value })} className="h-9 bg-white" /></label>
        <label className={field}><span className={label}>טלפון</span><Input value={data?.phone || ''} onChange={(e) => onChange({ phone: e.target.value })} className="h-9 bg-white" /></label>
        <label className={field}><span className={label}>אימייל</span><Input value={data?.email || ''} onChange={(e) => onChange({ email: e.target.value })} className="h-9 bg-white" /></label>
        <label className={field}><span className={label}>עיר</span><Input value={data?.city || ''} onChange={(e) => onChange({ city: e.target.value })} className="h-9 bg-white" /></label>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <label className={field}>
          <span className={label}>סטטוס</span>
          <select value={data?.employmentStatus || ''} onChange={(e) => onChange({ employmentStatus: e.target.value })} className="h-9 w-full rounded-md border border-input bg-white px-3 text-sm">
            <option value="">חדש</option>
            <option value="IN_PROCESS">בתהליך</option>
            <option value="EMPLOYED">התקבל</option>
            <option value="ENDED">ירד מהתקבלו / הסתיים</option>
            <option value="REJECTED">לא התקבל</option>
          </select>
        </label>
        <label className={field}>
          <span className={label}>תאריך ושעת ראיון</span>
          <Input type="datetime-local" value={data?.interviewDate || ''} onChange={(e) => onChange({ interviewDate: e.target.value })} className="h-9 bg-white" />
        </label>
        {data?.employmentStatus === 'EMPLOYED' && (
          <>
            <label className={field}>
              <span className={label}>תאריך התקבל</span>
              <Input type="date" value={data?.hiredAt || ''} onChange={(e) => onChange({ hiredAt: e.target.value })} className="h-9 bg-white" />
            </label>
            <label className={field}>
              <span className={label}>התקבל אל</span>
              <select value={data?.hiredToEmployerId || ''} onChange={(e) => onChange({ hiredToEmployerId: e.target.value })} className="h-9 w-full rounded-md border border-input bg-white px-3 text-sm">
                <option value="">בחר מעסיק</option>
                {employers.map((emp) => <option key={emp.id} value={emp.id}>{emp.name}</option>)}
              </select>
            </label>
          </>
        )}
      </div>
      <div className="flex justify-end gap-2">
        <Button size="sm" variant="outline" onClick={onCancel} disabled={saving} className="rounded-full">
          <X className="h-4 w-4" />
          ביטול
        </Button>
        <Button size="sm" onClick={onSave} disabled={saving} className="rounded-full bg-slate-950 hover:bg-slate-800">
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
          שמירה
        </Button>
      </div>
    </div>
  );
}
