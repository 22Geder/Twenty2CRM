'use client';

import { useEffect, useMemo, useState } from 'react';
import { Building2, CheckCircle, Clock, Loader2, MapPin, Plus, Search, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { EmployerLogo } from '@/components/employer-logo';

export interface PickerPositionItem {
  id: string;
  title: string;
  location?: string | null;
  active?: boolean;
  employer?: { id: string; name: string; logo?: string | null } | null;
}

export interface PickerEmployerItem {
  id: string;
  name: string;
}

export type StatusPositionSelection =
  | {
      mode: 'existing';
      positionId: string;
      allowInactivePosition: boolean;
      positionTitle: string;
    }
  | {
      mode: 'new';
      title: string;
      location: string;
      employerId: string;
      active: boolean;
    };

interface StatusPositionPickerModalProps {
  open: boolean;
  targetStatus: 'IN_PROCESS' | 'EMPLOYED';
  candidateName: string;
  defaultPositionId?: string | null;
  employers?: PickerEmployerItem[];
  saving?: boolean;
  onClose: () => void;
  onConfirm: (selection: StatusPositionSelection) => Promise<void> | void;
}

export function StatusPositionPickerModal(props: StatusPositionPickerModalProps) {
  if (!props.open) return null;
  return (
    <StatusPositionPickerModalInner
      key={`${props.targetStatus}:${props.candidateName}:${props.defaultPositionId || ''}`}
      {...props}
    />
  );
}

function StatusPositionPickerModalInner({
  targetStatus,
  candidateName,
  defaultPositionId,
  employers: propEmployers,
  saving = false,
  onClose,
  onConfirm,
}: StatusPositionPickerModalProps) {
  const [tab, setTab] = useState<'existing' | 'new'>('existing');
  const [positions, setPositions] = useState<PickerPositionItem[]>([]);
  const [employers, setEmployers] = useState<PickerEmployerItem[]>(propEmployers || []);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [includeInactive, setIncludeInactive] = useState(true);
  const [selectedId, setSelectedId] = useState<string>(defaultPositionId || '');
  const [newTitle, setNewTitle] = useState('');
  const [newLocation, setNewLocation] = useState('');
  const [newEmployerId, setNewEmployerId] = useState('');
  const [newActive, setNewActive] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    let cancelled = false;

    const reqs: Promise<void>[] = [
      fetch('/api/positions?limit=1000')
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (cancelled || !data) return;
          const list = (data.positions || data || []) as PickerPositionItem[];
          list.sort((a, b) => {
            if (Boolean(b.active) !== Boolean(a.active)) return Number(Boolean(b.active)) - Number(Boolean(a.active));
            return (a.title || '').localeCompare(b.title || '', 'he');
          });
          setPositions(list);
        })
        .catch(() => {}),
    ];

    if (!propEmployers || propEmployers.length === 0) {
      reqs.push(
        fetch('/api/employers')
          .then((r) => (r.ok ? r.json() : null))
          .then((data) => {
            if (cancelled || !data) return;
            setEmployers((data.employers || data || []) as PickerEmployerItem[]);
          })
          .catch(() => {})
      );
    }

    Promise.all(reqs).finally(() => {
      if (!cancelled) setLoading(false);
    });

    return () => {
      cancelled = true;
    };
  }, [propEmployers]);

  const filteredPositions = useMemo(() => {
    const q = search.trim().toLowerCase();
    return positions.filter((p) => {
      if (!includeInactive && p.active === false) return false;
      if (!q) return true;
      const hay = `${p.title || ''} ${p.location || ''} ${p.employer?.name || ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [positions, search, includeInactive]);

  const isHired = targetStatus === 'EMPLOYED';
  const selectedPos = positions.find((p) => p.id === selectedId) || null;
  const canSubmit =
    !saving &&
    (tab === 'existing' ? Boolean(selectedPos) : newTitle.trim().length >= 2);

  const handleSubmit = async () => {
    setErrorMsg('');
    if (tab === 'existing') {
      if (!selectedPos) {
        setErrorMsg('חובה לבחור משרה לפני שמירה.');
        return;
      }
      await onConfirm({
        mode: 'existing',
        positionId: selectedPos.id,
        allowInactivePosition: selectedPos.active === false,
        positionTitle: selectedPos.title,
      });
      return;
    }

    if (newTitle.trim().length < 2) {
      setErrorMsg('חובה להזין שם משרה (לפחות 2 תווים).');
      return;
    }
    await onConfirm({
      mode: 'new',
      title: newTitle.trim(),
      location: newLocation.trim(),
      employerId: newEmployerId,
      active: newActive,
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-[2px]"
      dir="rtl"
      role="dialog"
      aria-modal="true"
      aria-labelledby="status-position-modal-title"
    >
      <div className="flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-start justify-between border-b border-slate-100 px-5 py-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              {isHired ? (
                <CheckCircle className="h-5 w-5 text-emerald-600" />
              ) : (
                <Clock className="h-5 w-5 text-sky-600" />
              )}
              <h2 id="status-position-modal-title" className="text-base font-semibold text-slate-900">
                {isHired ? 'לאיזו משרה המועמד התקבל? (חובה)' : 'לאיזו משרה המועמד נכנס לתהליך? (חובה)'}
              </h2>
            </div>
            <p className="text-xs text-slate-500">
              מועמד: <span className="font-medium text-slate-700">{candidateName}</span> — בחירת המשרה מבטיחה סיווג מדויק ב-CRM וב-Meta ללא ערבוב תחומים.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="rounded-full p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-600"
            aria-label="סגירה"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex gap-2 border-b border-slate-100 bg-slate-50/70 px-5 py-2.5">
          <button
            type="button"
            onClick={() => {
              setTab('existing');
              setErrorMsg('');
            }}
            className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium transition ${
              tab === 'existing'
                ? 'bg-slate-900 text-white'
                : 'bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-100'
            }`}
          >
            <Search className="h-3.5 w-3.5" />
            בחירה ממשרה קיימת
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('new');
              setErrorMsg('');
            }}
            className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium transition ${
              tab === 'new'
                ? 'bg-slate-900 text-white'
                : 'bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-100'
            }`}
          >
            <Plus className="h-3.5 w-3.5" />
            הוספת משרה חדשה / לא רלוונטית
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4">
          {tab === 'existing' ? (
            <div className="space-y-3">
              <div className="relative">
                <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="חיפוש לפי שם משרה, עיר או מעסיק..."
                  autoFocus
                  className="ps-9"
                />
              </div>

              <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-600">
                <input
                  type="checkbox"
                  checked={includeInactive}
                  onChange={(e) => setIncludeInactive(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300"
                />
                הצג גם משרות לא פעילות / סגורות (למקרה שהמשרה כבר לא רלוונטית)
              </label>

              {loading ? (
                <div className="flex items-center justify-center gap-2 py-10 text-sm text-slate-500">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  טוען משרות מה-CRM...
                </div>
              ) : filteredPositions.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-200 p-6 text-center text-sm text-slate-500">
                  <p>לא נמצאה משרה מתאימה לחיפוש.</p>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setNewTitle(search.trim());
                      setTab('new');
                    }}
                    className="mt-3 rounded-full"
                  >
                    <Plus className="me-1 h-3.5 w-3.5" />
                    הוסף משרה חדשה (גם אם לא רלוונטית)
                  </Button>
                </div>
              ) : (
                <div className="max-h-72 space-y-1.5 overflow-y-auto pe-1">
                  {filteredPositions.slice(0, 150).map((pos) => {
                    const isSelected = selectedId === pos.id;
                    return (
                      <button
                        key={pos.id}
                        type="button"
                        onClick={() => setSelectedId(pos.id)}
                        className={`flex w-full items-start justify-between rounded-xl border px-3.5 py-2.5 text-start transition ${
                          isSelected
                            ? 'border-slate-900 bg-slate-50 ring-1 ring-slate-900'
                            : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/60'
                        }`}
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-sm font-medium text-slate-900">{pos.title}</span>
                            {pos.active === false && (
                              <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800">
                                לא פעילה
                              </span>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500">
                            {pos.employer?.name && (
                              <span className="inline-flex items-center gap-1.5">
                                <EmployerLogo name={pos.employer.name} logo={pos.employer.logo} size="sm" className="!w-6 !h-6 !rounded-md" />
                                {pos.employer.name}
                              </span>
                            )}
                            {pos.location && (
                              <span className="inline-flex items-center gap-1">
                                <MapPin className="h-3 w-3" />
                                {pos.location}
                              </span>
                            )}
                          </div>
                        </div>
                        <span
                          className={`mt-1 grid h-4 w-4 shrink-0 place-items-center rounded-full border text-[10px] ${
                            isSelected ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-300'
                          }`}
                        >
                          {isSelected ? 'V' : ''}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-3.5">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  שם המשרה (חובה)
                </label>
                <Input
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="למשל: מחסנאי מלגזן / נציג מכירות / שירות לקוחות"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    עיר / אזור
                  </label>
                  <Input
                    value={newLocation}
                    onChange={(e) => setNewLocation(e.target.value)}
                    placeholder="למשל: אשדוד / בית שמש / לוד"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    מעסיק (אופציונלי)
                  </label>
                  <select
                    value={newEmployerId}
                    onChange={(e) => setNewEmployerId(e.target.value)}
                    className="h-10 w-full rounded-md border border-input bg-white px-3 text-sm"
                  >
                    <option value="">בחירה אוטומטית / כללי</option>
                    {employers.map((emp) => (
                      <option key={emp.id} value={emp.id}>
                        {emp.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={!newActive}
                  onChange={(e) => setNewActive(!e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300"
                />
                <span>
                  <strong className="block font-medium text-slate-900">
                    משרה לא רלוונטית כרגע / לתיעוד בלבד
                  </strong>
                  תישמר כמשרה סגורה (לא פעילה) כדי לשמור על שיוך מדויק ב-CRM וב-Meta מבלי לפרסם אותה בקמפיינים.
                </span>
              </label>
            </div>
          )}

          {errorMsg && (
            <p className="mt-3 rounded-lg bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">
              {errorMsg}
            </p>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-slate-100 bg-slate-50/70 px-5 py-3.5">
          <Button type="button" variant="outline" onClick={onClose} disabled={saving} className="rounded-full">
            ביטול
          </Button>
          <Button
            type="button"
            onClick={handleSubmit}
            disabled={!canSubmit}
            className={`rounded-full ${isHired ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-sky-600 hover:bg-sky-700'} text-white`}
          >
            {saving && <Loader2 className="me-1.5 h-4 w-4 animate-spin" />}
            {isHired ? 'שמור וסמן התקבל' : 'שמור וסמן בתהליך'}
          </Button>
        </div>
      </div>
    </div>
  );
}
