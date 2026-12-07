import {
  Check,
  Edit3,
  Eye,
  FlaskConical,
  Plus,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  VALIDATION_LIMITS,
  type LabEquipmentDoc,
  type LabRoomId,
} from '../types/pacing';
import { LAB_ROOM_LABELS } from '../utils/calendarUtils';

interface LabEquipmentManagerModalProps {
  open: boolean;
  canEdit?: boolean;
  initialLabRoom?: LabRoomId;
  labEquipment: LabEquipmentDoc[];
  onClose: () => void;
  onCreateItem: (data: {
    labRoom: LabRoomId;
    name: string;
    quantity?: number | null;
    notes?: string;
  }) => Promise<string>;
  onUpdateItem: (
    itemId: string,
    data: {
      labRoom: LabRoomId;
      name: string;
      quantity?: number | null;
      notes?: string;
    }
  ) => Promise<void>;
  onDeleteItem: (itemId: string) => Promise<void>;
  onSeedStarterItems: (labRoom: LabRoomId) => Promise<number>;
}

export function LabEquipmentManagerModal({
  open,
  canEdit = false,
  initialLabRoom = '7-8-lab',
  labEquipment,
  onClose,
  onCreateItem,
  onUpdateItem,
  onDeleteItem,
  onSeedStarterItems,
}: LabEquipmentManagerModalProps) {
  const [activeRoom, setActiveRoom] = useState<LabRoomId>(initialLabRoom);

  const [newName, setNewName] = useState('');
  const [newQty, setNewQty] = useState('');
  const [newNotes, setNewNotes] = useState('');
  const [creating, setCreating] = useState(false);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editQty, setEditQty] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [editRoom, setEditRoom] = useState<LabRoomId>('7-8-lab');
  const [savingEdit, setSavingEdit] = useState(false);

  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [seeding, setSeeding] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setActiveRoom(initialLabRoom);
    setEditingId(null);
    setConfirmDeleteId(null);
    setErrorMsg(null);
    setStatusMsg(null);
  }, [open, initialLabRoom]);

  useEffect(() => {
    if (!open) return;
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        if (!creating && !savingEdit && !deletingId && !seeding) {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', handleEsc, true);
    return () => window.removeEventListener('keydown', handleEsc, true);
  }, [open, creating, savingEdit, deletingId, seeding, onClose]);

  const countsByRoom = useMemo(() => {
    let sixth = 0;
    let sevenEight = 0;
    for (const item of labEquipment) {
      if (item.labRoom === '6th-lab') sixth++;
      else if (item.labRoom === '7-8-lab') sevenEight++;
    }
    return { '6th-lab': sixth, '7-8-lab': sevenEight };
  }, [labEquipment]);

  const roomItems = useMemo(
    () =>
      labEquipment
        .filter((i) => i.labRoom === activeRoom)
        .sort((a, b) => a.name.localeCompare(b.name)),
    [labEquipment, activeRoom]
  );

  if (!open) return null;

  const parseQuantity = (raw: string): number | null => {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const num = Number(trimmed);
    if (!Number.isFinite(num) || num < 1) return null;
    return Math.min(Math.round(num), VALIDATION_LIMITS.LAB_EQUIPMENT_QTY_MAX);
  };

  const handleAddSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit) return;
    const clean = newName.trim();
    if (!clean) return;
    setCreating(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      await onCreateItem({
        labRoom: activeRoom,
        name: clean,
        quantity: parseQuantity(newQty),
        notes: newNotes.trim(),
      });
      setNewName('');
      setNewQty('');
      setNewNotes('');
      setStatusMsg(`Added "${clean}" to ${LAB_ROOM_LABELS[activeRoom]}.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to add equipment item.');
    } finally {
      setCreating(false);
    }
  };

  const startEditing = (item: LabEquipmentDoc) => {
    if (!canEdit) return;
    setEditingId(item.id);
    setEditRoom(item.labRoom);
    setEditName(item.name);
    setEditQty(item.quantity ? String(item.quantity) : '');
    setEditNotes(item.notes || '');
    setConfirmDeleteId(null);
    setErrorMsg(null);
    setStatusMsg(null);
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit || !editingId || !editName.trim()) return;
    setSavingEdit(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      await onUpdateItem(editingId, {
        labRoom: editRoom,
        name: editName.trim(),
        quantity: parseQuantity(editQty),
        notes: editNotes.trim(),
      });
      setEditingId(null);
      setStatusMsg('Updated equipment item.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to update item.');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleConfirmDelete = async (itemId: string) => {
    if (!canEdit) return;
    setDeletingId(itemId);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      await onDeleteItem(itemId);
      setConfirmDeleteId(null);
      if (editingId === itemId) setEditingId(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to delete item.');
    } finally {
      setDeletingId(null);
    }
  };

  const handleSeedStarter = async () => {
    if (!canEdit) return;
    setSeeding(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const added = await onSeedStarterItems(activeRoom);
      setStatusMsg(
        added > 0
          ? `Added ${added} common science lab ${added === 1 ? 'item' : 'items'} to ${LAB_ROOM_LABELS[activeRoom]}.`
          : `All common starter items are already in ${LAB_ROOM_LABELS[activeRoom]}.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to add starter items.');
    } finally {
      setSeeding(false);
    }
  };

  return (
    <div className="no-print fixed inset-0 z-50 flex items-center justify-center p-4">
      <div
        className="fixed inset-0 bg-slate-900/45"
        onClick={() => !creating && !savingEdit && !deletingId && !seeding && onClose()}
        aria-hidden="true"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Manage Shared Science Lab Equipment"
        className="relative z-10 w-full max-w-2xl bg-white border border-slate-200 rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
      >
        <div className="px-6 py-4 border-b border-slate-200 flex items-start justify-between gap-3 bg-orange-50/70">
          <div className="flex items-start gap-2.5">
            <div className="p-2 rounded-lg bg-orange-600 text-white shrink-0">
              <FlaskConical className="w-4 h-4" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-base font-bold text-slate-900">
                  Shared Science Lab Equipment
                </h2>
                {!canEdit && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-200/80 text-slate-700 text-[10px] font-bold">
                    <Eye className="w-3 h-3" />
                    View Only
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-600 mt-0.5">
                {canEdit
                  ? 'Science teachers (including SDC Science) and administrators can add, edit, or remove items. 6th Grade and 7th/8th Grade labs stay separate so teachers can spot equipment overlaps easily.'
                  : 'All staff can browse the shared lab equipment inventory. Ask a Science Teacher or Administrator to add, edit, or remove items.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={creating || savingEdit || Boolean(deletingId) || seeding}
            onClick={onClose}
            aria-label="Close lab equipment manager"
            className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-white rounded-lg cursor-pointer disabled:opacity-45"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Room Switcher */}
        <div className="px-6 pt-4 pb-3 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {(['6th-lab', '7-8-lab'] as const).map((room) => {
              const active = activeRoom === room;
              return (
                <button
                  key={room}
                  type="button"
                  onClick={() => {
                    setActiveRoom(room);
                    setEditingId(null);
                    setConfirmDeleteId(null);
                    setErrorMsg(null);
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
                    active
                      ? 'bg-orange-600 text-white border-orange-600 shadow-xs'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                  }`}
                >
                  <span>{LAB_ROOM_LABELS[room]}</span>
                  <span
                    className={`px-1.5 py-0.5 rounded text-[10px] font-bold tabular-nums ${
                      active
                        ? 'bg-white/25 text-white'
                        : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {countsByRoom[room]}
                  </span>
                </button>
              );
            })}
          </div>

          {canEdit && (
            <button
              type="button"
              disabled={seeding}
              onClick={handleSeedStarter}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-orange-800 bg-orange-50 hover:bg-orange-100 border border-orange-200 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
            >
              <Sparkles className="w-3.5 h-3.5" />
              {seeding ? 'Adding...' : '+ Add Common Starter Items'}
            </button>
          )}
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-4 space-y-4">
          {/* Add New Equipment Form (Science Teachers & Admins only) */}
          {canEdit && (
            <form
              onSubmit={handleAddSubmit}
              className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5"
            >
              <div className="text-xs font-bold text-slate-800">
                Add Item to {LAB_ROOM_LABELS[activeRoom]}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                <div className="sm:col-span-5">
                  <label
                    htmlFor="lab-new-name"
                    className="block text-[11px] font-semibold text-slate-600 mb-1"
                  >
                    Equipment Name *
                  </label>
                  <input
                    id="lab-new-name"
                    type="text"
                    required
                    maxLength={VALIDATION_LIMITS.LAB_EQUIPMENT_NAME_MAX}
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    placeholder="e.g., Compound Microscopes"
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-orange-600"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label
                    htmlFor="lab-new-qty"
                    className="block text-[11px] font-semibold text-slate-600 mb-1"
                  >
                    Quantity
                  </label>
                  <input
                    id="lab-new-qty"
                    type="number"
                    min={1}
                    max={VALIDATION_LIMITS.LAB_EQUIPMENT_QTY_MAX}
                    value={newQty}
                    onChange={(e) => setNewQty(e.target.value)}
                    placeholder="e.g., 16"
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-orange-600"
                  />
                </div>

                <div className="sm:col-span-3">
                  <label
                    htmlFor="lab-new-notes"
                    className="block text-[11px] font-semibold text-slate-600 mb-1"
                  >
                    Notes (Optional)
                  </label>
                  <input
                    id="lab-new-notes"
                    type="text"
                    maxLength={VALIDATION_LIMITS.LAB_EQUIPMENT_NOTES_MAX}
                    value={newNotes}
                    onChange={(e) => setNewNotes(e.target.value)}
                    placeholder="Cabinet / details"
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-orange-600"
                  />
                </div>

                <div className="sm:col-span-2 flex items-end">
                  <button
                    type="submit"
                    disabled={creating || !newName.trim()}
                    className="w-full inline-flex items-center justify-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-orange-600 hover:bg-orange-700 rounded-lg cursor-pointer disabled:opacity-50"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    {creating ? 'Adding' : 'Add'}
                  </button>
                </div>
              </div>
            </form>
          )}

          {errorMsg && (
            <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-xs font-medium text-red-700">
              {errorMsg}
            </div>
          )}
          {statusMsg && (
            <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs font-medium text-emerald-800">
              {statusMsg}
            </div>
          )}

          {/* Inventory List */}
          <div className="space-y-2">
            <div className="text-xs font-bold text-slate-700">
              {LAB_ROOM_LABELS[activeRoom]} Inventory ({roomItems.length})
            </div>

            {roomItems.length === 0 ? (
              <div className="p-6 text-center rounded-xl border border-dashed border-slate-300 bg-slate-50/60 space-y-2">
                <p className="text-xs text-slate-600">
                  No shared equipment items added to {LAB_ROOM_LABELS[activeRoom]} yet.
                </p>
                {canEdit && (
                  <p className="text-[11px] text-slate-500">
                    Add custom items above or click &ldquo;+ Add Common Starter Items&rdquo; to populate typical lab gear.
                  </p>
                )}
              </div>
            ) : (
              <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 overflow-hidden">
                {roomItems.map((item) => {
                  const isEditing = editingId === item.id;
                  const isConfirmDelete = confirmDeleteId === item.id;

                  if (isEditing) {
                    return (
                      <form
                        key={item.id}
                        onSubmit={handleSaveEdit}
                        className="p-3 bg-orange-50/40 space-y-2.5"
                      >
                        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                          <div className="sm:col-span-5">
                            <input
                              type="text"
                              required
                              maxLength={VALIDATION_LIMITS.LAB_EQUIPMENT_NAME_MAX}
                              value={editName}
                              onChange={(e) => setEditName(e.target.value)}
                              aria-label="Equipment name"
                              className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-orange-600"
                            />
                          </div>
                          <div className="sm:col-span-2">
                            <input
                              type="number"
                              min={1}
                              max={VALIDATION_LIMITS.LAB_EQUIPMENT_QTY_MAX}
                              value={editQty}
                              onChange={(e) => setEditQty(e.target.value)}
                              placeholder="Qty"
                              aria-label="Quantity"
                              className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-orange-600"
                            />
                          </div>
                          <div className="sm:col-span-3">
                            <select
                              value={editRoom}
                              onChange={(e) => setEditRoom(e.target.value as LabRoomId)}
                              aria-label="Lab room"
                              className="w-full px-2 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-orange-600"
                            >
                              <option value="6th-lab">6th Grade Lab</option>
                              <option value="7-8-lab">7th/8th Grade Lab</option>
                            </select>
                          </div>
                          <div className="sm:col-span-2 flex items-center gap-1 justify-end">
                            <button
                              type="submit"
                              disabled={savingEdit || !editName.trim()}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-white bg-orange-600 hover:bg-orange-700 rounded-lg cursor-pointer disabled:opacity-50"
                            >
                              <Check className="w-3.5 h-3.5" />
                              Save
                            </button>
                            <button
                              type="button"
                              disabled={savingEdit}
                              onClick={() => setEditingId(null)}
                              className="p-1.5 text-slate-500 hover:text-slate-800 cursor-pointer"
                              aria-label="Cancel edit"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                        <input
                          type="text"
                          maxLength={VALIDATION_LIMITS.LAB_EQUIPMENT_NOTES_MAX}
                          value={editNotes}
                          onChange={(e) => setEditNotes(e.target.value)}
                          placeholder="Optional notes or storage location"
                          aria-label="Equipment notes"
                          className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-orange-600"
                        />
                      </form>
                    );
                  }

                  return (
                    <div
                      key={item.id}
                      className="px-3.5 py-2.5 bg-white flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-xs font-semibold text-slate-900">
                            {item.name}
                          </span>
                          {typeof item.quantity === 'number' && item.quantity > 0 && (
                            <span className="px-1.5 py-0.5 rounded bg-orange-50 text-orange-800 border border-orange-200 text-[10px] font-bold tabular-nums">
                              Qty: {item.quantity}
                            </span>
                          )}
                        </div>
                        {item.notes && (
                          <p className="text-[11px] text-slate-500 mt-0.5 truncate">
                            {item.notes}
                          </p>
                        )}
                      </div>

                      {canEdit && (
                        <div className="flex items-center gap-1 shrink-0">
                          {isConfirmDelete ? (
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={deletingId === item.id}
                                onClick={() => void handleConfirmDelete(item.id)}
                                className="px-2 py-1 text-[11px] font-semibold text-white bg-red-600 hover:bg-red-700 rounded cursor-pointer disabled:opacity-50"
                              >
                                {deletingId === item.id ? 'Removing...' : 'Remove'}
                              </button>
                              <button
                                type="button"
                                disabled={deletingId === item.id}
                                onClick={() => setConfirmDeleteId(null)}
                                className="px-1.5 py-1 text-[11px] font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() => startEditing(item)}
                                aria-label={`Edit ${item.name}`}
                                className="p-1.5 text-slate-500 hover:text-indigo-700 hover:bg-slate-100 rounded-md cursor-pointer"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(item.id)}
                                aria-label={`Remove ${item.name}`}
                                className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-md cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        <div className="px-6 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end">
          <button
            type="button"
            disabled={creating || savingEdit || Boolean(deletingId) || seeding}
            onClick={onClose}
            className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 cursor-pointer disabled:opacity-45"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
