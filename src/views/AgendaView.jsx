import React, { useMemo, useState } from 'react';
import {
  ArrowUpDown,
  Building2,
  Edit2,
  FileText,
  Globe,
  Mail,
  MapPin,
  Phone,
  Plus,
  Save,
  Search,
  Trash2,
  UserRound,
  X,
} from 'lucide-react';
import AsyncActionButton from '../components/AsyncActionButton';
import useDialogFocus from '../hooks/useDialogFocus';
import usePendingAction from '../hooks/usePendingAction';
import { hasPermission } from '../utils/userPermissions';
import useIncrementalFeed from '../hooks/useIncrementalFeed';

const DEFAULT_FORM = {
  name: '',
  contactType: 'supplier',
  phone: '',
  email: '',
  address: '',
  website: '',
  taxId: '',
  contactPerson: '',
  notes: '',
  isActive: true,
};

const CONTACT_TYPE_META = {
  supplier: {
    label: 'Proveedor',
    tone: 'border-sky-200 bg-sky-50 text-sky-700',
  },
  wholesaler: {
    label: 'Mayorista',
    tone: 'border-violet-200 bg-violet-50 text-violet-700',
  },
};

const STATUS_META = {
  active: {
    label: 'Activo',
    tone: 'border-emerald-200 bg-emerald-50 text-emerald-700',
  },
  inactive: {
    label: 'Inactivo',
    tone: 'border-slate-200 bg-slate-100 text-slate-500',
  },
};

const shortDate = new Intl.DateTimeFormat('es-AR', { day: '2-digit', month: '2-digit', year: '2-digit' });
const formatDateShort = (value) => {
  if (!value) return '--/--/--';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return '--/--/--';
  return shortDate.format(parsed);
};

const normalizeText = (value) =>
  String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

function ContactTypeBadge({ type = 'supplier' }) {
  const meta = CONTACT_TYPE_META[type] || CONTACT_TYPE_META.supplier;
  return (
    <span className={`inline-flex rounded-full border px-2.5 py-1 text-[10px] font-black uppercase tracking-[0.12em] ${meta.tone}`}>
      {meta.label}
    </span>
  );
}

function ContactStatusBadge({ isActive = true }) {
  const meta = isActive ? STATUS_META.active : STATUS_META.inactive;
  return (
    <span className={`inline-flex rounded-full border px-2.5 py-1 text-[10px] font-black uppercase tracking-[0.12em] ${meta.tone}`}>
      {meta.label}
    </span>
  );
}

function AgendaFormModal({
  isOpen,
  mode = 'create',
  formData,
  setFormData,
  onClose,
  onSubmit,
  submitPending = false,
  isOfflineReadOnly = false,
  canQueueOfflineActions = false,
}) {
  const dialogRef = React.useRef(null);
  const busyRef = React.useRef(submitPending);
  const titleId = React.useId();
  busyRef.current = submitPending;
  useDialogFocus(dialogRef, onClose, busyRef, isOpen);

  if (!isOpen) return null;

  const isEdit = mode === 'edit';
  const fieldClass = 'flex min-w-0 flex-col gap-2 rounded-[18px] border border-slate-200 bg-slate-50/90 p-3 [@media(max-height:1023px)]:gap-1 [@media(max-height:1023px)]:py-2';
  const labelClass = 'text-[10px] font-black uppercase leading-[14px] tracking-[0.12em] text-slate-500';
  const controlClass = 'w-full min-w-0 rounded-[14px] border border-slate-200 bg-white px-3 py-2.5 text-sm font-semibold text-slate-700 [@media(max-height:1023px)]:py-1';

  return (
    <div className="fixed inset-0 z-30 flex items-center justify-center p-4 backdrop-blur-[2px]" style={{ backgroundColor: 'rgba(15, 23, 42, 0.3)' }}>
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-busy={submitPending}
        tabIndex={-1}
        className="record-dialog w-full max-w-3xl max-h-[90dvh] rounded-[28px] border border-slate-200 bg-white shadow-[0_24px_80px_rgba(15,23,42,0.16)] flex flex-col overflow-hidden"
      >
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-6 py-4 shrink-0 [@media(max-height:1023px)]:py-2">
          <div className="min-w-0">
            <p id={titleId} className="text-[10px] font-black uppercase leading-[14px] tracking-[0.14em] text-slate-500">
              {isEdit ? 'Editar contacto' : 'Nuevo contacto'}
            </p>
            <h3 className="mt-1 line-clamp-2 text-xl font-black leading-tight text-slate-900 [overflow-wrap:anywhere]" title={isEdit ? formData.name : undefined}>
              {isEdit ? formData.name || 'Contacto' : 'Alta en agenda'}
            </h3>
          </div>
          <button
            type="button"
            aria-label="Cerrar formulario de contacto"
            disabled={submitPending}
            onClick={onClose}
            className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-500 transition hover:bg-slate-50 shrink-0"
          >
            <X size={18} />
          </button>
        </div>

        <div className="scrollbar-visible min-h-0 overflow-y-auto overscroll-contain">
          <fieldset disabled={submitPending} className="grid min-w-0 gap-4 px-6 py-5 md:grid-cols-2 [@media(max-height:1023px)]:gap-2 [@media(max-height:1023px)]:py-2">
            <label className={`${fieldClass} md:col-span-2`}>
              <span className={labelClass}>
                Nombre / empresa
              </span>
              <input
                type="text"
                data-dialog-initial-focus
                value={formData.name}
                onChange={(event) => setFormData((prev) => ({ ...prev, name: event.target.value }))}
                className={controlClass}
              />
            </label>

            <label className={fieldClass}>
              <span className={labelClass}>
                Tipo
              </span>
              <select
                value={formData.contactType}
                onChange={(event) => setFormData((prev) => ({ ...prev, contactType: event.target.value }))}
                className={controlClass}
              >
                <option value="supplier">Proveedor</option>
                <option value="wholesaler">Mayorista</option>
              </select>
            </label>

            <label className={fieldClass}>
              <span className={labelClass}>
                Persona de contacto
              </span>
              <input
                type="text"
                value={formData.contactPerson}
                onChange={(event) => setFormData((prev) => ({ ...prev, contactPerson: event.target.value }))}
                className={controlClass}
              />
            </label>

            <label className={fieldClass}>
              <span className={labelClass}>
                Teléfono
              </span>
              <input
                type="text"
                value={formData.phone}
                onChange={(event) => setFormData((prev) => ({ ...prev, phone: event.target.value }))}
                className={controlClass}
              />
            </label>

            <label className={fieldClass}>
              <span className={labelClass}>
                Email
              </span>
              <input
                type="email"
                value={formData.email}
                onChange={(event) => setFormData((prev) => ({ ...prev, email: event.target.value }))}
                className={controlClass}
              />
            </label>

            <label className={fieldClass}>
              <span className={labelClass}>
                Web
              </span>
              <input
                type="text"
                value={formData.website}
                onChange={(event) => setFormData((prev) => ({ ...prev, website: event.target.value }))}
                className={controlClass}
              />
            </label>

            <label className={fieldClass}>
              <span className={labelClass}>
                CUIT / dato fiscal
              </span>
              <input
                type="text"
                value={formData.taxId}
                onChange={(event) => setFormData((prev) => ({ ...prev, taxId: event.target.value }))}
                className={controlClass}
              />
            </label>

            <label className={`${fieldClass} md:col-span-2`}>
              <span className={labelClass}>
                Dirección
              </span>
              <input
                type="text"
                value={formData.address}
                onChange={(event) => setFormData((prev) => ({ ...prev, address: event.target.value }))}
                className={controlClass}
              />
            </label>

            <label className={`${fieldClass} md:col-span-2`}>
              <span className={labelClass}>
                Notas
              </span>
              <textarea
                rows={3}
                value={formData.notes}
                onChange={(event) => setFormData((prev) => ({ ...prev, notes: event.target.value }))}
                className={`${controlClass} resize-none`}
              />
            </label>
          </fieldset>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-3 border-t border-slate-200 px-6 py-4 shrink-0 bg-white [@media(max-height:1023px)]:py-2">
          {isOfflineReadOnly && (
            <p className="mr-auto text-xs font-semibold text-slate-500">
              {canQueueOfflineActions ? 'Se guardará en Pendientes para confirmar con conexión.' : 'Modo solo lectura activo.'}
            </p>
          )}
          <div className="flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              disabled={submitPending}
              onClick={onClose}
              className="rounded-[14px] border border-slate-200 bg-white px-4 py-2 text-sm font-bold text-slate-600 transition hover:bg-slate-50"
            >
              Cancelar
            </button>
            <AsyncActionButton
              type="button"
              onAction={onSubmit}
              pending={submitPending}
              disabled={isOfflineReadOnly && !canQueueOfflineActions}
              loadingLabel={isEdit ? 'Guardando...' : 'Creando...'}
              className="inline-flex items-center gap-2 rounded-[14px] border border-emerald-200 bg-emerald-600 px-4 py-2 text-sm font-black text-white transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60"
            >
              <Save size={14} />
              {isEdit ? 'Guardar cambios' : 'Crear contacto'}
            </AsyncActionButton>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function AgendaView({
  contacts = [],
  currentUser,
  isOfflineReadOnly = false,
  canQueueOfflineActions = false,
  onCreateContact,
  onUpdateContact,
  onDeleteContact,
}) {
  const { isPending, runAction } = usePendingAction();
  const [searchTerm, setSearchTerm] = useState('');
  const [typeFilter, setTypeFilter] = useState('Todos');
  const [statusFilter, setStatusFilter] = useState('Activos');
  const [sortBy, setSortBy] = useState('name_asc');
  const [selectedContactId, setSelectedContactId] = useState(null);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [modalMode, setModalMode] = useState('create');
  const [formData, setFormData] = useState(DEFAULT_FORM);

  const canCreateAgenda = hasPermission(currentUser, 'agenda.create') && (!isOfflineReadOnly || canQueueOfflineActions);
  const canEditAgenda = hasPermission(currentUser, 'agenda.edit') && (!isOfflineReadOnly || canQueueOfflineActions);
  const canDeleteAgenda = hasPermission(currentUser, 'agenda.delete') && (!isOfflineReadOnly || canQueueOfflineActions);

  const indexedContacts = useMemo(() => (
    (Array.isArray(contacts) ? contacts : []).filter(Boolean).map((contact) => ({
      contact,
      fields: [
        contact.name,
        contact.phone,
        contact.email,
        contact.taxId,
        contact.contactPerson,
        contact.website,
        contact.address,
      ].map(normalizeText),
    }))
  ), [contacts]);

  const orderedContacts = useMemo(() => {
    const filtered = indexedContacts.filter(({ contact }) => {
      const matchesType =
        typeFilter === 'Todos' ||
        (typeFilter === 'Proveedor' && contact.contactType === 'supplier') ||
        (typeFilter === 'Mayorista' && contact.contactType === 'wholesaler');

      const matchesStatus =
        statusFilter === 'Todos' ||
        (statusFilter === 'Activos' && contact.isActive !== false) ||
        (statusFilter === 'Inactivos' && contact.isActive === false);

      return matchesType && matchesStatus;
    });

    filtered.sort(({ contact: a }, { contact: b }) => {
      if (sortBy === 'name_desc') return String(b.name || '').localeCompare(String(a.name || ''));
      if (sortBy === 'created_desc') return new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime();
      if (sortBy === 'created_asc') return new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime();
      return String(a.name || '').localeCompare(String(b.name || ''));
    });

    return filtered;
  }, [indexedContacts, sortBy, statusFilter, typeFilter]);

  const { sortedContacts, hudStats } = useMemo(() => {
    const query = normalizeText(searchTerm);
    const result = [];
    let suppliers = 0;
    let wholesalers = 0;
    for (const { contact, fields } of orderedContacts) {
      if (query && !fields.some((field) => field.includes(query))) continue;
      result.push(contact);
      if (contact.contactType === 'supplier') suppliers++;
      if (contact.contactType === 'wholesaler') wholesalers++;
    }
    return {
      sortedContacts: result,
      hudStats: { total: indexedContacts.length, visible: result.length, suppliers, wholesalers },
    };
  }, [indexedContacts.length, orderedContacts, searchTerm]);

  const selectedContact = useMemo(
    () => sortedContacts.find((contact) => String(contact.id) === String(selectedContactId)),
    [selectedContactId, sortedContacts],
  );

  const visibleContactsFeed = useIncrementalFeed(sortedContacts, {
    batchSize: 15,
    compactBatchSize: 10,
    resetKey: `${searchTerm}|${typeFilter}|${statusFilter}|${sortBy}|${sortedContacts.length}`,
  });

  const openCreateModal = () => {
    setModalMode('create');
    setFormData(DEFAULT_FORM);
    setIsModalOpen(true);
  };

  const openEditModal = (contact) => {
    setModalMode('edit');
    setFormData({
      name: contact.name || '',
      contactType: contact.contactType || 'supplier',
      phone: contact.phone || '',
      email: contact.email || '',
      address: contact.address || '',
      website: contact.website || '',
      taxId: contact.taxId || '',
      contactPerson: contact.contactPerson || '',
      notes: contact.notes || '',
      isActive: contact.isActive !== false,
    });
    setSelectedContactId(contact.id);
    setIsModalOpen(true);
  };

  const handleSubmit = async () => {
    if (!formData.name.trim()) return;

    if (modalMode === 'create') {
      const created = await onCreateContact?.(formData);
      if (created?.id) {
        setSelectedContactId(created.id);
        setIsModalOpen(false);
      }
      return;
    }

    if (!selectedContact?.id) return;
    const updated = await onUpdateContact?.(selectedContact.id, formData);
    if (updated?.id || updated === true) {
      setIsModalOpen(false);
    }
  };

  const handleDelete = async (contact) => {
    if (!contact?.id) return;
    const confirmed = window.confirm(`¿Desactivar a ${contact.name}?`);
    if (!confirmed) return;

    const result = await onDeleteContact?.(contact.id);
    if (result) {
      setSelectedContactId(contact.id);
    }
  };

  return (
    <div className="agenda-view relative flex h-full min-h-0 min-w-0 gap-4">
      <section className="flex min-h-0 min-w-0 flex-1 flex-col rounded-[28px] border border-slate-200 bg-white/90 shadow-[0_18px_45px_rgba(15,23,42,0.08)]">
        <div className="border-b border-slate-200 px-4 py-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <p className="text-[9px] font-black uppercase tracking-[0.18em] text-slate-500">
                  Agenda comercial
                </p>
                <span className="inline-flex items-center rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-bold text-slate-500">
                  {hudStats.visible !== hudStats.total && `${hudStats.visible} de `}{hudStats.total} {hudStats.total === 1 ? 'registro' : 'registros'}
                </span>
              </div>
              <h2 className="mt-1 text-lg font-black leading-tight text-slate-900">Proveedores y mayoristas</h2>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2">
              <div className="grid gap-2 grid-cols-2">
                <div className="h-9 rounded-[12px] border border-sky-200 bg-sky-50 px-3 py-2 flex items-center justify-center">
                  <div>
                    <p className="text-[8px] font-black uppercase tracking-[0.12em] text-sky-600 leading-none">Proveedores</p>
                    <p className="text-xs font-black text-sky-800 leading-none">{hudStats.suppliers}</p>
                  </div>
                </div>
                <div className="h-9 rounded-[12px] border border-violet-200 bg-violet-50 px-3 py-2 flex items-center justify-center">
                  <div>
                    <p className="text-[8px] font-black uppercase tracking-[0.12em] text-violet-600 leading-none">Mayoristas</p>
                    <p className="text-xs font-black text-violet-800 leading-none">{hudStats.wholesalers}</p>
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={openCreateModal}
                disabled={!canCreateAgenda}
                className="inline-flex h-9 items-center gap-2 rounded-[12px] border border-emerald-200 bg-emerald-600 px-4 text-xs font-black text-white transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50 shrink-0"
              >
                <Plus size={14} />
                Nuevo contacto
              </button>
            </div>
          </div>

          <div className="mt-3 grid gap-2 grid-cols-1 md:grid-cols-[2.3fr_1fr_1fr_1fr] 2xl:grid-cols-[2fr_1fr_1fr_1fr]">
            <label className="flex min-w-0 items-center gap-2 rounded-[12px] border border-slate-400 bg-white px-3 py-2 hover:border-slate-500 transition">
              <Search size={15} className="shrink-0 text-slate-500" />
              <input
                type="text"
                aria-label="Buscar contactos en la agenda"
                value={searchTerm}
                onChange={(event) => setSearchTerm(event.target.value)}
                placeholder="Buscar nombre, teléfono, email, CUIT o contacto..."
                className="min-w-0 w-full bg-transparent text-xs font-semibold text-slate-700 outline-none placeholder:text-slate-500"
              />
            </label>

            <select
              aria-label="Tipo de contacto"
              value={typeFilter}
              onChange={(event) => setTypeFilter(event.target.value)}
              className="rounded-[12px] border border-slate-400 bg-white px-3 py-2 text-xs font-bold text-slate-700 outline-none hover:border-slate-500 transition"
            >
              <option>Todos</option>
              <option>Proveedor</option>
              <option>Mayorista</option>
            </select>

            <select
              aria-label="Estado del contacto"
              value={statusFilter}
              onChange={(event) => setStatusFilter(event.target.value)}
              className="rounded-[12px] border border-slate-400 bg-white px-3 py-2 text-xs font-bold text-slate-700 outline-none hover:border-slate-500 transition"
            >
              <option>Activos</option>
              <option>Inactivos</option>
              <option>Todos</option>
            </select>

            <div className="relative">
              <select
                aria-label="Ordenar contactos"
                value={sortBy}
                onChange={(event) => setSortBy(event.target.value)}
                className="w-full rounded-[12px] border border-slate-400 bg-white px-3 py-2 text-xs font-bold text-slate-700 outline-none hover:border-slate-500 transition appearance-none pr-8"
              >
                <option value="name_asc">Nombre A-Z</option>
                <option value="name_desc">Nombre Z-A</option>
                <option value="created_desc">Más recientes</option>
                <option value="created_asc">Más antiguos</option>
              </select>
              <ArrowUpDown size={13} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 pointer-events-none" />
            </div>
          </div>
        </div>

        <div ref={visibleContactsFeed.scrollRef} className="custom-scrollbar scrollbar-visible mt-3 min-h-0 flex-1 scroll-pt-16 overflow-auto px-3 pb-3" onScroll={visibleContactsFeed.handleScroll}>
          <table aria-label="Proveedores y mayoristas" className="agenda-table w-full min-w-[800px] table-fixed border-separate border-spacing-0 overflow-clip rounded-[22px] border border-slate-200">
            <thead className="sticky top-0 z-10">
              <tr className="bg-slate-50 text-left text-[10px] font-black uppercase tracking-[0.14em] text-slate-500">
                <th className="w-[112px] 2xl:w-[132px]">Tipo</th>
                <th>Nombre / empresa</th>
                <th className="w-1/5">Contacto</th>
                <th className="w-[16%] 2xl:w-[18%]">Datos fiscales</th>
                <th className="w-[116px] 2xl:w-[14%]">Canal principal</th>
                <th className="w-[82px] 2xl:w-[100px]">Alta</th>
                <th className="w-[96px] text-right 2xl:w-[128px]">Acciones</th>
              </tr>
            </thead>
            <tbody className="bg-white">
              {visibleContactsFeed.visibleItems.map((contact) => {
                const isSelected = String(contact.id) === String(selectedContactId);
                const primaryChannel = contact.phone ? 'Teléfono' : contact.email ? 'Email' : contact.website ? 'Web' : 'Sin canal';

                return (
                  <tr
                    key={contact.id}
                    onClick={() => setSelectedContactId(contact.id)}
                    className={`cursor-pointer transition ${isSelected ? 'bg-fuchsia-50/60' : 'hover:bg-slate-50/80'}`}
                  >
                    <td>
                      <div className="flex flex-col gap-1 2xl:gap-2">
                        <ContactTypeBadge type={contact.contactType} />
                        <ContactStatusBadge isActive={contact.isActive !== false} />
                      </div>
                    </td>
                    <td>
                      <button
                        type="button"
                        title={contact.name}
                        aria-label={`Ver ficha de ${contact.name}`}
                        aria-current={isSelected || undefined}
                        className="line-clamp-2 w-full text-left text-sm font-black text-slate-900 [overflow-wrap:anywhere]"
                      >
                        {contact.name}
                      </button>
                      <p className="mt-1 truncate text-xs font-semibold text-slate-500" title={contact.contactPerson}>
                        {contact.contactPerson || 'Sin responsable'}
                      </p>
                    </td>
                    <td>
                      <div className="space-y-1">
                        <p className="truncate text-sm font-semibold text-slate-700" title={contact.phone}>{contact.phone || '--'}</p>
                        <p className="truncate text-xs font-medium text-slate-500" title={contact.email}>{contact.email || 'Sin email'}</p>
                      </div>
                    </td>
                    <td>
                      <p className="truncate text-sm font-semibold text-slate-700" title={contact.taxId}>{contact.taxId || '--'}</p>
                      <p className="mt-1 truncate text-xs font-medium text-slate-500" title={contact.address}>
                        {contact.address || 'Sin dirección'}
                      </p>
                    </td>
                    <td>
                      <p className="text-sm font-semibold text-slate-700">{primaryChannel}</p>
                      {contact.website && (
                        <p className="mt-1 truncate text-xs font-medium text-slate-500" title={contact.website}>
                          {contact.phone || contact.email ? 'Web disponible' : contact.website}
                        </p>
                      )}
                    </td>
                    <td className="whitespace-nowrap text-sm font-semibold text-slate-500">
                      {formatDateShort(contact.createdAt)}
                    </td>
                    <td>
                      <div className="flex items-center justify-end gap-1.5 2xl:gap-2">
                        {canEditAgenda && (
                          <button
                            type="button"
                            aria-label={`Editar contacto ${contact.name}`}
                            title="Editar contacto"
                            onClick={(event) => {
                              event.stopPropagation();
                              openEditModal(contact);
                            }}
                            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-500 transition hover:border-sky-200 hover:bg-sky-50 hover:text-sky-700 2xl:h-9 2xl:w-9"
                          >
                            <Edit2 size={15} />
                          </button>
                        )}
                        {canDeleteAgenda && contact.isActive !== false && (
                          <AsyncActionButton
                            type="button"
                            aria-label={`Desactivar contacto ${contact.name}`}
                            title="Desactivar contacto"
                            onAction={(event) => {
                              event?.stopPropagation?.();
                              return runAction(`agenda-delete:${contact.id}`, () => handleDelete(contact));
                            }}
                            pending={isPending(`agenda-delete:${contact.id}`)}
                            loadingContent={<Trash2 size={15} className="animate-pulse" />}
                            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-500 transition hover:border-red-200 hover:bg-red-50 hover:text-red-600 2xl:h-9 2xl:w-9"
                          >
                            <Trash2 size={15} />
                          </AsyncActionButton>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
              {sortedContacts.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-4 py-12 text-center">
                    <div className="mx-auto max-w-sm">
                      <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-full border border-slate-200 bg-slate-50 text-slate-400">
                        <Building2 size={22} />
                      </div>
                      <p className="text-base font-black text-slate-800">No hay contactos para mostrar</p>
                      <p className="mt-1 text-sm font-medium text-slate-500">
                        Ajustá filtros o cargá un nuevo proveedor / mayorista.
                      </p>
                    </div>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {sortedContacts.length > 0 && (
          <div className="border-t border-slate-200 bg-white px-4 py-2 text-[11px] font-semibold text-slate-500">
            Mostrando <span className="font-black text-slate-700">{visibleContactsFeed.visibleCount}</span> de <span className="font-black text-slate-700">{sortedContacts.length}</span> {sortedContacts.length === 1 ? 'contacto' : 'contactos'}
          </div>
        )}
      </section>

      <aside className="flex min-h-0 w-[336px] shrink-0 flex-col rounded-[28px] border border-slate-200 bg-white/90 shadow-[0_18px_45px_rgba(15,23,42,0.08)] [overflow-wrap:anywhere] 2xl:w-[360px]">
        {selectedContact ? (
          <>
            <div className="shrink-0 border-b border-slate-200 p-3 2xl:px-5 2xl:py-4">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[10px] font-black uppercase tracking-[0.14em] text-slate-500">Ficha del contacto</p>
                  <h3 className="scrollbar-visible mt-1 max-h-[24dvh] overflow-y-auto text-xl font-black text-slate-900">{selectedContact.name}</h3>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <ContactTypeBadge type={selectedContact.contactType} />
                    <ContactStatusBadge isActive={selectedContact.isActive !== false} />
                  </div>
                </div>
                {canEditAgenda && (
                  <button
                    type="button"
                    onClick={() => openEditModal(selectedContact)}
                    className="inline-flex shrink-0 items-center gap-2 rounded-[14px] border border-slate-200 bg-white px-3 py-2 text-xs font-black text-slate-600 transition hover:bg-slate-50"
                  >
                    <Edit2 size={14} />
                    Editar
                  </button>
                )}
              </div>
            </div>

            <div key={selectedContact.id} className="custom-scrollbar scrollbar-visible min-h-0 flex-1 space-y-3 overflow-y-auto p-3 2xl:px-5 2xl:py-4 [&_svg]:shrink-0">
              <div className="rounded-[20px] border border-slate-200 bg-slate-50/90 p-4">
                <div className="space-y-3">
                  <div className="flex items-start gap-3">
                    <UserRound size={16} className="mt-0.5 text-slate-400" />
                    <div>
                      <p className="text-[10px] font-black uppercase tracking-[0.12em] text-slate-500">Contacto</p>
                      <p className="mt-1 text-sm font-semibold text-slate-700">{selectedContact.contactPerson || 'Sin responsable asignado'}</p>
                    </div>
                  </div>
                  <div className="flex items-start gap-3">
                    <Phone size={16} className="mt-0.5 text-slate-400" />
                    <div>
                      <p className="text-[10px] font-black uppercase tracking-[0.12em] text-slate-500">Teléfono</p>
                      <p className="mt-1 text-sm font-semibold text-slate-700">{selectedContact.phone || '--'}</p>
                    </div>
                  </div>
                  <div className="flex items-start gap-3">
                    <Mail size={16} className="mt-0.5 text-slate-400" />
                    <div>
                      <p className="text-[10px] font-black uppercase tracking-[0.12em] text-slate-500">Email</p>
                      <p className="mt-1 text-sm font-semibold text-slate-700">{selectedContact.email || '--'}</p>
                    </div>
                  </div>
                  <div className="flex items-start gap-3">
                    <Globe size={16} className="mt-0.5 text-slate-400" />
                    <div>
                      <p className="text-[10px] font-black uppercase tracking-[0.12em] text-slate-500">Web</p>
                      <p className="mt-1 text-sm font-semibold text-slate-700">{selectedContact.website || '--'}</p>
                    </div>
                  </div>
                </div>
              </div>

              <div className="rounded-[20px] border border-slate-200 bg-slate-50/90 p-4">
                <div className="space-y-3">
                  <div className="flex items-start gap-3">
                    <Building2 size={16} className="mt-0.5 text-slate-400" />
                    <div>
                      <p className="text-[10px] font-black uppercase tracking-[0.12em] text-slate-500">Tipo de cuenta</p>
                      <p className="mt-1 text-sm font-semibold text-slate-700">
                        {(CONTACT_TYPE_META[selectedContact.contactType] || CONTACT_TYPE_META.supplier).label}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-start gap-3">
                    <FileText size={16} className="mt-0.5 text-slate-400" />
                    <div>
                      <p className="text-[10px] font-black uppercase tracking-[0.12em] text-slate-500">CUIT / fiscal</p>
                      <p className="mt-1 text-sm font-semibold text-slate-700">{selectedContact.taxId || '--'}</p>
                    </div>
                  </div>
                  <div className="flex items-start gap-3">
                    <MapPin size={16} className="mt-0.5 text-slate-400" />
                    <div>
                      <p className="text-[10px] font-black uppercase tracking-[0.12em] text-slate-500">Dirección</p>
                      <p className="mt-1 text-sm font-semibold text-slate-700">{selectedContact.address || 'Sin dirección cargada'}</p>
                    </div>
                  </div>
                </div>
              </div>

              <div className="rounded-[20px] border border-slate-200 bg-slate-50/90 p-4">
                <p className="text-[10px] font-black uppercase tracking-[0.12em] text-slate-500">Notas</p>
                <p className="mt-2 whitespace-pre-wrap text-sm font-medium leading-6 text-slate-600">
                  {selectedContact.notes || 'Sin observaciones registradas.'}
                </p>
              </div>
            </div>
          </>
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
            <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-full border border-slate-200 bg-slate-50 text-slate-400">
              <Building2 size={24} />
            </div>
            <p className="text-lg font-black text-slate-800">Seleccioná un contacto</p>
            <p className="mt-1 text-sm font-medium text-slate-500">
              Vas a poder ver teléfono, email, CUIT, dirección y notas en un mismo panel.
            </p>
          </div>
        )}
      </aside>

      <AgendaFormModal
        isOpen={isModalOpen}
        mode={modalMode}
        formData={formData}
        setFormData={setFormData}
        onClose={() => setIsModalOpen(false)}
        onSubmit={() => runAction(`agenda-form:${modalMode}:${selectedContact?.id || 'create'}`, handleSubmit)}
        submitPending={isPending(`agenda-form:${modalMode}:${selectedContact?.id || 'create'}`)}
        isOfflineReadOnly={isOfflineReadOnly}
        canQueueOfflineActions={canQueueOfflineActions}
      />
    </div>
  );
}
