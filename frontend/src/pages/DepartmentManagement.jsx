import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { createPortal } from 'react-dom';
import {
  Building2,
  Plus,
  Search,
  Edit3,
  Eye,
  Power,
  Users,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  X,
  ArrowRight,
  GitBranch
} from 'lucide-react';
import Card from '../components/ui/Card';
import Button from '../components/ui/Button';
import Notice from '../components/ui/Notice';
import SectionHeader from '../components/ui/SectionHeader';
import {
  fetchDepartments,
  fetchDepartmentDetail,
  createDepartment,
  updateDepartment,
  updateDepartmentStatus,
  fetchAdminWorkers,
  assignWorkerDepartment,
  fetchCategoryMappings,
  updateCategoryMapping
} from '../services/api';
import { useLanguage } from '../i18n';

const KNOWN_CATEGORIES = [
  'Dirty Conditions',
  'Illegal Parking',
  'Street Condition',
  'Noise - Residential',
  'Water Maintenance',
  'Sidewalk Condition',
];

const EMPTY_FORM = {
  department_name: '',
  department_code: '',
  description: '',
  contact_person: '',
  contact_email: '',
  contact_number: '',
  supported_categories: [],
  status: 'Active',
};

export default function DepartmentManagement() {
  const { t, tCategory } = useLanguage();
  const [activeSubTab, setActiveSubTab] = useState('departments'); // 'departments' | 'workers' | 'categories'

  // Departments state
  const [departments, setDepartments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');

  // Workers state
  const [workers, setWorkers] = useState([]);
  const [unassignedWorkersCount, setUnassignedWorkersCount] = useState(0);
  const [workerDeptFilter, setWorkerDeptFilter] = useState('ALL');

  // Category mappings state
  const [mappings, setMappings] = useState([]);
  const [mappingDrafts, setMappingDrafts] = useState({});
  const [savingMappingCat, setSavingMappingCat] = useState(null);

  // Notifications
  const [successMsg, setSuccessMsg] = useState(null);
  const [errorMsg, setErrorMsg] = useState(null);

  // Modals
  const [formModalMode, setFormModalMode] = useState(null); // 'add' | 'edit' | null
  const [editingDeptId, setEditingDeptId] = useState(null);
  const [formData, setFormData] = useState(EMPTY_FORM);
  const [formStepConfirm, setFormStepConfirm] = useState(false);
  const [formError, setFormError] = useState(null);
  const [submittingForm, setSubmittingForm] = useState(false);

  const [statusModalDept, setStatusModalDept] = useState(null);
  const [submittingStatus, setSubmittingStatus] = useState(false);

  const [detailModalData, setDetailModalData] = useState(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  const [workerAssignModal, setWorkerAssignModal] = useState(null);
  const [workerTargetDept, setWorkerTargetDept] = useState('');
  const [workerAssignError, setWorkerAssignError] = useState(null);
  const [submittingWorkerAssign, setSubmittingWorkerAssign] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    const [deptRes, workerRes, mapRes] = await Promise.all([
      fetchDepartments(),
      fetchAdminWorkers(),
      fetchCategoryMappings(),
    ]);
    if (deptRes.success) {
      setDepartments(deptRes.data || []);
    } else {
      setErrorMsg(deptRes.error || t('common.unknownError'));
    }
    if (workerRes.success && workerRes.data) {
      setWorkers(workerRes.data.workers || []);
      setUnassignedWorkersCount(workerRes.data.unassigned_count || 0);
    }
    if (mapRes.success) {
      const mList = mapRes.data || [];
      setMappings(mList);
      const drafts = {};
      KNOWN_CATEGORIES.forEach((cat) => {
        const found = mList.find((m) => m.category_name.toLowerCase() === cat.toLowerCase());
        drafts[cat] = found?.department_code || '';
      });
      mList.forEach((m) => {
        if (!(m.category_name in drafts)) drafts[m.category_name] = m.department_code || '';
      });
      setMappingDrafts(drafts);
    }
    setLoading(false);
  }, [t]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const hasOpenModal = Boolean(
    formModalMode || statusModalDept || detailModalData || loadingDetail || workerAssignModal
  );

  useEffect(() => {
    if (!hasOpenModal) return undefined;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (e) => {
      if (e.key !== 'Escape') return;
      if (formModalMode && !submittingForm) {
        setFormModalMode(null);
        setFormStepConfirm(false);
      } else if (statusModalDept && !submittingStatus) {
        setStatusModalDept(null);
      } else if (detailModalData) {
        setDetailModalData(null);
      } else if (workerAssignModal && !submittingWorkerAssign) {
        setWorkerAssignModal(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [
    hasOpenModal,
    formModalMode,
    submittingForm,
    statusModalDept,
    submittingStatus,
    detailModalData,
    workerAssignModal,
    submittingWorkerAssign,
  ]);

  const activeDepartments = useMemo(
    () => departments.filter((d) => d.status === 'Active'),
    [departments]
  );

  const filteredDepartments = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return departments.filter((d) => {
      if (statusFilter !== 'ALL' && d.status !== statusFilter) return false;
      if (q) {
        const hay = `${d.department_name} ${d.department_code} ${d.description || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [departments, searchQuery, statusFilter]);

  const filteredWorkers = useMemo(() => {
    return workers.filter((w) => {
      if (workerDeptFilter === 'ALL') return true;
      if (workerDeptFilter === 'UNASSIGNED') return !w.department;
      return (w.department || '').toUpperCase() === workerDeptFilter.toUpperCase();
    });
  }, [workers, workerDeptFilter]);

  const openAddModal = () => {
    setFormModalMode('add');
    setEditingDeptId(null);
    setFormData(EMPTY_FORM);
    setFormStepConfirm(false);
    setFormError(null);
  };

  const openEditModal = (dept) => {
    setFormModalMode('edit');
    setEditingDeptId(dept.id);
    setFormData({
      department_name: dept.department_name || '',
      department_code: dept.department_code || '',
      description: dept.description || '',
      contact_person: dept.contact_person || '',
      contact_email: dept.contact_email || '',
      contact_number: dept.contact_number || '',
      supported_categories: Array.isArray(dept.supported_categories) ? dept.supported_categories : [],
      status: dept.status || 'Active',
    });
    setFormStepConfirm(false);
    setFormError(null);
  };

  const toggleCategoryInForm = (cat) => {
    setFormData((prev) => {
      const exists = prev.supported_categories.includes(cat);
      return {
        ...prev,
        supported_categories: exists
          ? prev.supported_categories.filter((c) => c !== cat)
          : [...prev.supported_categories, cat],
      };
    });
  };

  const handleFormSubmit = async (e) => {
    e.preventDefault();
    setFormError(null);

    const name = formData.department_name.trim();
    const code = formData.department_code.trim().toUpperCase();

    if (!name || !code) {
      setFormError(t('deptMgmt.validationRequired'));
      return;
    }
    if (formModalMode === 'add' && !/^[A-Z0-9][A-Z0-9_-]{1,19}$/.test(code)) {
      setFormError(t('deptMgmt.validationCodeFormat'));
      return;
    }

    // Require explicit confirmation step before creating a new department
    if (formModalMode === 'add' && !formStepConfirm) {
      setFormStepConfirm(true);
      return;
    }

    setSubmittingForm(true);
    let res;
    if (formModalMode === 'add') {
      res = await createDepartment({
        department_code: code,
        department_name: name,
        description: formData.description.trim(),
        contact_person: formData.contact_person.trim() || null,
        contact_email: formData.contact_email.trim() || null,
        contact_number: formData.contact_number.trim() || null,
        supported_categories: formData.supported_categories,
        status: formData.status,
      });
    } else {
      res = await updateDepartment(editingDeptId, {
        department_name: name,
        description: formData.description.trim(),
        contact_person: formData.contact_person.trim() || null,
        contact_email: formData.contact_email.trim() || null,
        contact_number: formData.contact_number.trim() || null,
        supported_categories: formData.supported_categories,
      });
    }

    setSubmittingForm(false);
    if (res.success) {
      setSuccessMsg(res.data?.message || 'Saved.');
      setFormModalMode(null);
      setFormStepConfirm(false);
      loadAll();
    } else {
      setFormStepConfirm(false);
      setFormError(res.error || t('common.unknownError'));
    }
  };

  const handleConfirmStatusChange = async () => {
    if (!statusModalDept) return;
    const nextStatus = statusModalDept.status === 'Active' ? 'Inactive' : 'Active';
    setSubmittingStatus(true);
    const res = await updateDepartmentStatus(statusModalDept.id, nextStatus);
    setSubmittingStatus(false);
    if (res.success) {
      setSuccessMsg(res.data?.message || 'Status updated.');
      setStatusModalDept(null);
      loadAll();
    } else {
      setErrorMsg(res.error || t('common.unknownError'));
      setStatusModalDept(null);
    }
  };

  const handleOpenDetail = async (dept) => {
    setLoadingDetail(true);
    setDetailModalData(null);
    const res = await fetchDepartmentDetail(dept.id);
    setLoadingDetail(false);
    if (res.success && res.data) {
      setDetailModalData(res.data);
    } else {
      setErrorMsg(res.error || t('common.unknownError'));
    }
  };

  const handleOpenWorkerAssign = (worker) => {
    setWorkerAssignModal(worker);
    setWorkerTargetDept(
      worker.department && activeDepartments.some((d) => d.department_code === worker.department)
        ? worker.department
        : activeDepartments[0]?.department_code || ''
    );
    setWorkerAssignError(null);
  };

  const handleWorkerAssignSubmit = async (e) => {
    e.preventDefault();
    if (!workerAssignModal || !workerTargetDept) return;
    setSubmittingWorkerAssign(true);
    setWorkerAssignError(null);
    const res = await assignWorkerDepartment(workerAssignModal.id, workerTargetDept);
    setSubmittingWorkerAssign(false);
    if (res.success) {
      setSuccessMsg(res.data?.message || 'Worker assigned.');
      setWorkerAssignModal(null);
      loadAll();
    } else {
      setWorkerAssignError(res.error || t('common.unknownError'));
    }
  };

  const handleSaveCategoryMapping = async (categoryName) => {
    setSavingMappingCat(categoryName);
    setErrorMsg(null);
    const deptCode = mappingDrafts[categoryName] || '';
    const res = await updateCategoryMapping(categoryName, deptCode);
    setSavingMappingCat(null);
    if (res.success) {
      setSuccessMsg(res.data?.message || 'Mapping updated.');
      loadAll();
    } else {
      setErrorMsg(res.error || t('common.unknownError'));
    }
  };

  const allCategoryNames = useMemo(() => {
    const set = new Set(KNOWN_CATEGORIES);
    mappings.forEach((m) => set.add(m.category_name));
    return Array.from(set);
  }, [mappings]);

  return (
    <div className="space-y-6">
      <SectionHeader
        index="07"
        title={t('deptMgmt.sectionTitle')}
        subtitle={t('deptMgmt.sectionSubtitle')}
        action={
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="outline" onClick={loadAll}>
              <RefreshCw className="w-3.5 h-3.5 mr-1" />
              {t('common.refresh')}
            </Button>
            <Button size="sm" variant="primary" onClick={openAddModal}>
              <Plus className="w-3.5 h-3.5 mr-1" />
              {t('deptMgmt.addDeptBtn')}
            </Button>
          </div>
        }
      />

      {successMsg && (
        <Notice variant="success" title={t('common.success')}>
          {successMsg}
        </Notice>
      )}
      {errorMsg && (
        <Notice variant="danger" title={t('common.error')}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>{errorMsg}</span>
            <Button size="xs" variant="outline" onClick={loadAll}>
              <RefreshCw className="w-3 h-3 mr-1" />
              {t('common.refresh')}
            </Button>
          </div>
        </Notice>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-px bg-[var(--rule)] border border-[var(--rule)] rounded-[2px] overflow-hidden">
        <div className="p-4 bg-[var(--sheet)]">
          <div className="font-mono text-[10px] uppercase tracking-wider text-[var(--ink-2)]">
            {t('deptMgmt.kpiTotalDepts')}
          </div>
          <div className="font-serif text-2xl text-[var(--ink)] tabular-nums mt-1">{departments.length}</div>
        </div>
        <div className="p-4 bg-[var(--sheet)]">
          <div className="font-mono text-[10px] uppercase tracking-wider text-[var(--survey-green)]">
            {t('deptMgmt.kpiActiveDepts')}
          </div>
          <div className="font-serif text-2xl text-[var(--survey-green)] tabular-nums mt-1">
            {activeDepartments.length}
          </div>
        </div>
        <div className="p-4 bg-[var(--sheet)]">
          <div className="font-mono text-[10px] uppercase tracking-wider text-[var(--ink-2)]">
            {t('deptMgmt.kpiInactiveDepts')}
          </div>
          <div className="font-serif text-2xl text-[var(--ink-2)] tabular-nums mt-1">
            {departments.length - activeDepartments.length}
          </div>
        </div>
        <div className="p-4 bg-[var(--sheet)]">
          <div className="font-mono text-[10px] uppercase tracking-wider text-[var(--ink-2)]">
            {t('deptMgmt.kpiAssignedWorkers')}
          </div>
          <div className="font-serif text-2xl text-[var(--ink)] tabular-nums mt-1">
            {workers.length - unassignedWorkersCount}
          </div>
        </div>
        <div className="p-4 bg-[var(--sheet)] col-span-2 sm:col-span-1">
          <div className="font-mono text-[10px] uppercase tracking-wider text-[#8B5A06]">
            {t('deptMgmt.kpiUnassignedWorkers')}
          </div>
          <div className="font-serif text-2xl text-[#8B5A06] tabular-nums mt-1">
            {unassignedWorkersCount}
          </div>
        </div>
      </div>

      {/* Sub-navigation tabs */}
      <div className="flex border-b border-[var(--rule)] gap-4 sm:gap-6 text-sm overflow-x-auto">
        <button
          type="button"
          onClick={() => setActiveSubTab('departments')}
          className={`pb-3 font-medium flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 ${
            activeSubTab === 'departments'
              ? 'border-b-2 border-[#254A40] text-[#254A40]'
              : 'text-[#68716A] hover:text-[#252C29]'
          }`}
        >
          <Building2 className="w-4 h-4" />
          <span>{t('deptMgmt.tabDepartments')} ({departments.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveSubTab('workers')}
          className={`pb-3 font-medium flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 ${
            activeSubTab === 'workers'
              ? 'border-b-2 border-[#254A40] text-[#254A40]'
              : 'text-[#68716A] hover:text-[#252C29]'
          }`}
        >
          <Users className="w-4 h-4" />
          <span>{t('deptMgmt.tabWorkers')} ({workers.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveSubTab('categories')}
          className={`pb-3 font-medium flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 ${
            activeSubTab === 'categories'
              ? 'border-b-2 border-[#254A40] text-[#254A40]'
              : 'text-[#68716A] hover:text-[#252C29]'
          }`}
        >
          <GitBranch className="w-4 h-4" />
          <span>{t('deptMgmt.tabCategories')} ({allCategoryNames.length})</span>
        </button>
      </div>

      {/* TAB 1: Departments List */}
      {activeSubTab === 'departments' && (
        <Card
          title={t('deptMgmt.tabDepartments')}
          headerAction={
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[var(--ink-2)] absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={t('deptMgmt.searchPlaceholder')}
                  className="text-xs pl-8 pr-3 py-1.5 bg-[var(--sheet)] border border-[var(--rule)] rounded-[4px] w-56 text-[var(--ink)] focus:outline-none focus:border-[var(--survey-green)]"
                />
              </div>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="text-xs px-2.5 py-1.5 bg-[var(--sheet)] border border-[var(--rule)] rounded-[4px] text-[var(--ink)]"
              >
                <option value="ALL">{t('deptMgmt.filterAll')}</option>
                <option value="Active">{t('deptMgmt.filterActive')}</option>
                <option value="Inactive">{t('deptMgmt.filterInactive')}</option>
              </select>
            </div>
          }
        >
          {loading ? (
            <div className="py-10 text-center text-xs text-[var(--ink-2)]">{t('common.loading')}</div>
          ) : filteredDepartments.length === 0 ? (
            <div className="py-10 text-center text-xs text-[var(--ink-2)]">{t('deptMgmt.noDeptsFound')}</div>
          ) : (
            <div className="overflow-x-auto -mx-5 -my-5">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-[var(--rule)] bg-[var(--paper)] text-[var(--ink-2)]">
                    <th className="px-5 py-3 font-semibold">{t('deptMgmt.colDeptName')}</th>
                    <th className="px-3 py-3 font-semibold">{t('deptMgmt.colDeptCode')}</th>
                    <th className="px-3 py-3 font-semibold">{t('deptMgmt.colDescription')}</th>
                    <th className="px-3 py-3 font-semibold text-right">{t('deptMgmt.colWorkers')}</th>
                    <th className="px-3 py-3 font-semibold text-right">{t('deptMgmt.colComplaints')}</th>
                    <th className="px-3 py-3 font-semibold">{t('deptMgmt.colStatus')}</th>
                    <th className="px-5 py-3 font-semibold text-right">{t('deptMgmt.colActions')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--rule)]">
                  {filteredDepartments.map((dept) => (
                    <tr key={dept.id} className="hover:bg-[var(--paper)]/60">
                      <td className="px-5 py-3 font-semibold text-[var(--ink)]">
                        <div>{dept.department_name}</div>
                        {dept.contact_person && (
                          <div className="text-[11px] font-normal text-[var(--ink-2)]">{dept.contact_person}</div>
                        )}
                      </td>
                      <td className="px-3 py-3 font-mono font-bold text-[#254A40] whitespace-nowrap">
                        {dept.department_code}
                      </td>
                      <td className="px-3 py-3 text-[var(--ink-2)] max-w-[260px]">
                        <div className="line-clamp-2">{dept.description || '—'}</div>
                      </td>
                      <td className="px-3 py-3 text-right font-mono font-semibold text-[var(--ink)]">
                        {dept.staff_count || 0}
                      </td>
                      <td className="px-3 py-3 text-right font-mono text-[var(--ink-2)] whitespace-nowrap">
                        <span className="font-semibold text-[#8B5A06]">{dept.open_tickets || 0}</span> / {dept.total_complaints || 0}
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap">
                        <span
                          className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                            dept.status === 'Active'
                              ? 'bg-[#367454]/15 text-[#367454]'
                              : 'bg-[#ECEAE2] text-[#68716A]'
                          }`}
                        >
                          {dept.status}
                        </span>
                      </td>
                      <td className="px-5 py-3 text-right whitespace-nowrap">
                        <div className="flex items-center justify-end gap-1.5">
                          <Button size="xs" variant="ghost" onClick={() => handleOpenDetail(dept)}>
                            <Eye className="w-3 h-3 mr-1" /> {t('deptMgmt.viewBtn')}
                          </Button>
                          <Button size="xs" variant="outline" onClick={() => openEditModal(dept)}>
                            <Edit3 className="w-3 h-3 mr-1" /> {t('deptMgmt.editBtn')}
                          </Button>
                          <Button
                            size="xs"
                            variant={dept.status === 'Active' ? 'ghost' : 'primary'}
                            onClick={() => setStatusModalDept(dept)}
                          >
                            <Power className="w-3 h-3 mr-1" />
                            {dept.status === 'Active' ? t('deptMgmt.deactivateBtn') : t('deptMgmt.activateBtn')}
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {/* TAB 2: Worker Association */}
      {activeSubTab === 'workers' && (
        <Card
          title={t('deptMgmt.workersTitle')}
          subtitle={t('deptMgmt.workersSubtitle')}
          headerAction={
            <select
              value={workerDeptFilter}
              onChange={(e) => setWorkerDeptFilter(e.target.value)}
              className="text-xs px-2.5 py-1.5 bg-[var(--sheet)] border border-[var(--rule)] rounded-[4px] text-[var(--ink)]"
            >
              <option value="ALL">{t('deptMgmt.filterAllDepts')}</option>
              <option value="UNASSIGNED">{t('deptMgmt.filterUnassigned')}</option>
              {departments.map((d) => (
                <option key={d.id} value={d.department_code}>
                  {d.department_code} — {d.department_name}
                </option>
              ))}
            </select>
          }
        >
          {filteredWorkers.length === 0 ? (
            <div className="py-10 text-center text-xs text-[var(--ink-2)]">{t('deptMgmt.noWorkersFound')}</div>
          ) : (
            <div className="overflow-x-auto -mx-5 -my-5">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-[var(--rule)] bg-[var(--paper)] text-[var(--ink-2)]">
                    <th className="px-5 py-3 font-semibold">{t('staffWorkspace.assignedOfficerLabel')}</th>
                    <th className="px-3 py-3 font-semibold">{t('adminDashboard.citizenEmailLabel')}</th>
                    <th className="px-3 py-3 font-semibold">{t('staffWorkspace.departmentLabel')}</th>
                    <th className="px-3 py-3 font-semibold text-right">{t('citizenUpgrade.adminActiveCases')}</th>
                    <th className="px-3 py-3 font-semibold text-right">{t('citizenUpgrade.adminClosedCases')}</th>
                    <th className="px-5 py-3 font-semibold text-right">{t('deptMgmt.colActions')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--rule)]">
                  {filteredWorkers.map((w) => (
                    <tr key={w.id} className="hover:bg-[var(--paper)]/60">
                      <td className="px-5 py-3 font-semibold text-[var(--ink)]">{w.full_name}</td>
                      <td className="px-3 py-3 font-mono text-[var(--ink-2)]">{w.email}</td>
                      <td className="px-3 py-3">
                        {w.department ? (
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono font-bold text-[#254A40]">{w.department}</span>
                            <span className="text-[var(--ink-2)]">({w.department_name || w.department})</span>
                            {w.department_status === 'Inactive' && (
                              <span className="px-1.5 py-0.5 rounded bg-[#B4483E]/15 text-[#B4483E] text-[10px]">
                                Inactive
                              </span>
                            )}
                          </div>
                        ) : (
                          <span className="px-2 py-0.5 rounded bg-[#C59A52]/20 text-[#8F6A2A] font-semibold text-[11px]">
                            {t('deptMgmt.unassignedBadge')}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-3 text-right font-mono font-semibold text-[#8B5A06]">
                        {w.active_ticket_count || 0}
                      </td>
                      <td className="px-3 py-3 text-right font-mono font-semibold text-[#367454]">
                        {w.closed_ticket_count || 0}
                      </td>
                      <td className="px-5 py-3 text-right">
                        <Button size="xs" variant="outline" onClick={() => handleOpenWorkerAssign(w)}>
                          <ArrowRight className="w-3 h-3 mr-1" /> {t('deptMgmt.assignWorkerBtn')}
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {/* TAB 3: Complaint Category Mapping */}
      {activeSubTab === 'categories' && (
        <Card title={t('deptMgmt.categoriesTitle')} subtitle={t('deptMgmt.categoriesSubtitle')}>
          <div className="overflow-x-auto -mx-5 -my-5">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-[var(--rule)] bg-[var(--paper)] text-[var(--ink-2)]">
                  <th className="px-5 py-3 font-semibold">{t('deptMgmt.colCategory')}</th>
                  <th className="px-3 py-3 font-semibold">{t('deptMgmt.colMappedDept')}</th>
                  <th className="px-3 py-3 font-semibold">{t('deptMgmt.colMappingStatus')}</th>
                  <th className="px-5 py-3 font-semibold text-right">{t('deptMgmt.colActions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--rule)]">
                {allCategoryNames.map((catName) => {
                  const currentMap = mappings.find(
                    (m) => m.category_name.toLowerCase() === catName.toLowerCase()
                  );
                  const isUnmapped = !currentMap || !currentMap.department_code;
                  const isInactive = currentMap?.department_status === 'Inactive';
                  return (
                    <tr key={catName} className="hover:bg-[var(--paper)]/60">
                      <td className="px-5 py-3 font-semibold text-[var(--ink)]">{tCategory(catName)}</td>
                      <td className="px-3 py-3">
                        <select
                          value={mappingDrafts[catName] ?? ''}
                          onChange={(e) =>
                            setMappingDrafts((prev) => ({ ...prev, [catName]: e.target.value }))
                          }
                          className="text-xs px-2.5 py-1.5 bg-[var(--sheet)] border border-[var(--rule)] rounded-[4px] text-[var(--ink)] min-w-[220px]"
                        >
                          <option value="">— {t('staffWorkspace.unassigned')} —</option>
                          {activeDepartments.map((d) => (
                            <option key={d.id} value={d.department_code}>
                              {d.department_code} — {d.department_name}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-3 py-3">
                        {isUnmapped ? (
                          <span className="inline-flex items-center gap-1 text-[11px] text-[#8F6A2A]">
                            <AlertTriangle className="w-3.5 h-3.5" /> {t('deptMgmt.unmappedWarning')}
                          </span>
                        ) : isInactive ? (
                          <span className="inline-flex items-center gap-1 text-[11px] text-[#B4483E]">
                            <AlertTriangle className="w-3.5 h-3.5" /> {t('deptMgmt.inactiveMappingWarning')}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[11px] text-[#367454] font-medium">
                            <CheckCircle2 className="w-3.5 h-3.5" /> {t('deptMgmt.activeRouting')}
                          </span>
                        )}
                      </td>
                      <td className="px-5 py-3 text-right">
                        <Button
                          size="xs"
                          variant="outline"
                          loading={savingMappingCat === catName}
                          disabled={savingMappingCat === catName}
                          onClick={() => handleSaveCategoryMapping(catName)}
                        >
                          {t('deptMgmt.saveMappingBtn')}
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* Add / Edit Department Modal */}
      {formModalMode &&
        createPortal(
          <div
            className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center bg-[#101820]/65 backdrop-blur-xs p-0 sm:p-4"
            role="dialog"
            aria-modal="true"
            onClick={() => !submittingForm && setFormModalMode(null)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="bg-[var(--sheet)] border border-[var(--rule)] rounded-t-[8px] sm:rounded-[6px] w-full sm:w-[min(600px,calc(100vw-32px))] max-h-[95dvh] sm:max-h-[calc(100dvh-32px)] flex flex-col overflow-hidden shadow-2xl"
            >
              <div className="shrink-0 px-5 py-3.5 border-b border-[var(--rule)] bg-[var(--paper)]/70 flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <h3 className="text-base font-serif font-bold text-[var(--ink)] truncate">
                    {formStepConfirm
                      ? t('deptMgmt.createConfirmTitle')
                      : formModalMode === 'add'
                      ? t('deptMgmt.addModalTitle')
                      : t('deptMgmt.editModalTitle', { code: formData.department_code })}
                  </h3>
                </div>
                <button
                  type="button"
                  aria-label={t('common.close')}
                  onClick={() => setFormModalMode(null)}
                  className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-[4px] text-[var(--ink-2)] hover:text-[var(--ink)] hover:bg-[var(--paper)] cursor-pointer shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <form onSubmit={handleFormSubmit} className="flex flex-col flex-1 min-h-0">
                <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4 space-y-3.5 text-xs">
                  {formError && (
                    <div className="p-2.5 bg-[var(--brick)]/10 border border-[var(--brick)]/30 rounded-[4px] text-[var(--brick)] flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>{formError}</span>
                    </div>
                  )}

                  {formStepConfirm ? (
                    <div className="space-y-3">
                      <p className="text-[var(--ink-2)]">{t('deptMgmt.createConfirmDesc')}</p>
                      <div className="p-3.5 bg-[var(--paper)] border border-[var(--rule)] rounded-[4px] space-y-1.5">
                        <div><strong>{t('deptMgmt.fieldName')}:</strong> {formData.department_name}</div>
                        <div><strong>{t('deptMgmt.fieldCode')}:</strong> <span className="font-mono">{formData.department_code.toUpperCase()}</span></div>
                        <div><strong>{t('deptMgmt.fieldStatus')}:</strong> {formData.status}</div>
                        {formData.description && <div><strong>{t('deptMgmt.fieldDesc')}:</strong> {formData.description}</div>}
                        {formData.contact_person && <div><strong>{t('deptMgmt.fieldContactPerson')}:</strong> {formData.contact_person}</div>}
                        {formData.contact_email && <div><strong>{t('deptMgmt.fieldContactEmail')}:</strong> {formData.contact_email}</div>}
                        {formData.contact_number && <div><strong>{t('deptMgmt.fieldContactNumber')}:</strong> {formData.contact_number}</div>}
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block font-semibold text-[var(--ink)] mb-1">
                            {t('deptMgmt.fieldName')} <span className="text-[var(--brick)]">*</span>
                          </label>
                          <input
                            type="text"
                            value={formData.department_name}
                            onChange={(e) => setFormData((p) => ({ ...p, department_name: e.target.value }))}
                            className="w-full px-3 py-2 bg-[var(--sheet)] border border-[var(--rule)] rounded-[4px] text-[var(--ink)]"
                            required
                          />
                        </div>
                        <div>
                          <label className="block font-semibold text-[var(--ink)] mb-1">
                            {t('deptMgmt.fieldCode')} <span className="text-[var(--brick)]">*</span>
                          </label>
                          <input
                            type="text"
                            value={formData.department_code}
                            disabled={formModalMode === 'edit'}
                            onChange={(e) =>
                              setFormData((p) => ({ ...p, department_code: e.target.value.toUpperCase() }))
                            }
                            className="w-full px-3 py-2 font-mono bg-[var(--sheet)] border border-[var(--rule)] rounded-[4px] text-[var(--ink)] disabled:bg-[var(--paper)]"
                            required
                          />
                          {formModalMode === 'add' && (
                            <span className="text-[10px] text-[var(--ink-2)] block mt-0.5">
                              {t('deptMgmt.fieldCodeHint')}
                            </span>
                          )}
                        </div>
                      </div>

                      <div>
                        <label className="block font-semibold text-[var(--ink)] mb-1">
                          {t('deptMgmt.fieldDesc')}
                        </label>
                        <textarea
                          rows={2}
                          value={formData.description}
                          onChange={(e) => setFormData((p) => ({ ...p, description: e.target.value }))}
                          className="w-full px-3 py-2 bg-[var(--sheet)] border border-[var(--rule)] rounded-[4px] text-[var(--ink)]"
                        />
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <div>
                          <label className="block font-semibold text-[var(--ink)] mb-1">
                            {t('deptMgmt.fieldContactPerson')}
                          </label>
                          <input
                            type="text"
                            value={formData.contact_person}
                            onChange={(e) => setFormData((p) => ({ ...p, contact_person: e.target.value }))}
                            className="w-full px-3 py-2 bg-[var(--sheet)] border border-[var(--rule)] rounded-[4px] text-[var(--ink)]"
                          />
                        </div>
                        <div>
                          <label className="block font-semibold text-[var(--ink)] mb-1">
                            {t('deptMgmt.fieldContactEmail')}
                          </label>
                          <input
                            type="email"
                            value={formData.contact_email}
                            onChange={(e) => setFormData((p) => ({ ...p, contact_email: e.target.value }))}
                            className="w-full px-3 py-2 bg-[var(--sheet)] border border-[var(--rule)] rounded-[4px] text-[var(--ink)]"
                          />
                        </div>
                        <div>
                          <label className="block font-semibold text-[var(--ink)] mb-1">
                            {t('deptMgmt.fieldContactNumber')}
                          </label>
                          <input
                            type="text"
                            value={formData.contact_number}
                            onChange={(e) => setFormData((p) => ({ ...p, contact_number: e.target.value }))}
                            className="w-full px-3 py-2 bg-[var(--sheet)] border border-[var(--rule)] rounded-[4px] text-[var(--ink)]"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="block font-semibold text-[var(--ink)] mb-1.5">
                          {t('deptMgmt.fieldCategories')}
                        </label>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 p-2.5 bg-[var(--paper)] border border-[var(--rule)] rounded-[4px]">
                          {KNOWN_CATEGORIES.map((cat) => (
                            <label key={cat} className="flex items-center gap-2 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={formData.supported_categories.includes(cat)}
                                onChange={() => toggleCategoryInForm(cat)}
                              />
                              <span>{tCategory(cat)}</span>
                            </label>
                          ))}
                        </div>
                      </div>

                      {formModalMode === 'add' && (
                        <div>
                          <label className="block font-semibold text-[var(--ink)] mb-1">
                            {t('deptMgmt.fieldStatus')}
                          </label>
                          <select
                            value={formData.status}
                            onChange={(e) => setFormData((p) => ({ ...p, status: e.target.value }))}
                            className="w-full px-3 py-2 bg-[var(--sheet)] border border-[var(--rule)] rounded-[4px] text-[var(--ink)]"
                          >
                            <option value="Active">{t('deptMgmt.filterActive')}</option>
                            <option value="Inactive">{t('deptMgmt.filterInactive')}</option>
                          </select>
                        </div>
                      )}
                    </>
                  )}
                </div>

                <div className="shrink-0 px-5 py-3 border-t border-[var(--rule)] bg-[var(--sheet)] flex justify-end gap-2">
                  {formStepConfirm ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setFormStepConfirm(false)}
                      disabled={submittingForm}
                    >
                      {t('deptMgmt.backBtn')}
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setFormModalMode(null)}
                      disabled={submittingForm}
                    >
                      {t('common.cancel')}
                    </Button>
                  )}
                  <Button type="submit" variant="primary" size="sm" loading={submittingForm} disabled={submittingForm}>
                    {formModalMode === 'edit'
                      ? t('deptMgmt.saveChangesBtn')
                      : formStepConfirm
                      ? t('deptMgmt.confirmCreateBtn')
                      : t('deptMgmt.reviewCreateBtn')}
                  </Button>
                </div>
              </form>
            </div>
          </div>,
          document.body
        )}

      {/* Activate / Deactivate Confirmation Modal */}
      {statusModalDept &&
        createPortal(
          <div
            className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center bg-[#101820]/65 backdrop-blur-xs p-0 sm:p-4"
            role="dialog"
            aria-modal="true"
            onClick={() => !submittingStatus && setStatusModalDept(null)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="bg-[var(--sheet)] border border-[var(--rule)] rounded-t-[8px] sm:rounded-[6px] w-full sm:w-[min(460px,calc(100vw-32px))] max-h-[95dvh] sm:max-h-[calc(100dvh-32px)] flex flex-col overflow-hidden shadow-2xl"
            >
              <div className="shrink-0 px-5 py-3.5 border-b border-[var(--rule)] bg-[var(--paper)]/70 flex items-start justify-between gap-2">
                <h3 className="text-base font-serif font-bold text-[var(--ink)]">
                  {t('deptMgmt.statusConfirmTitle', {
                    action:
                      statusModalDept.status === 'Active'
                        ? t('deptMgmt.deactivateBtn')
                        : t('deptMgmt.activateBtn'),
                    name: statusModalDept.department_name,
                  })}
                </h3>
                <button
                  type="button"
                  onClick={() => setStatusModalDept(null)}
                  className="p-1 text-[var(--ink-2)] hover:text-[var(--ink)] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4 text-xs text-[var(--ink-2)]">
                {statusModalDept.status === 'Active'
                  ? t('deptMgmt.statusConfirmDeactivateDesc')
                  : t('deptMgmt.statusConfirmActivateDesc')}
              </div>
              <div className="shrink-0 px-5 py-3 border-t border-[var(--rule)] bg-[var(--sheet)] flex justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setStatusModalDept(null)}
                  disabled={submittingStatus}
                >
                  {t('common.cancel')}
                </Button>
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  loading={submittingStatus}
                  disabled={submittingStatus}
                  onClick={handleConfirmStatusChange}
                >
                  {t('deptMgmt.confirmStatusBtn', {
                    action:
                      statusModalDept.status === 'Active'
                        ? t('deptMgmt.deactivateBtn')
                        : t('deptMgmt.activateBtn'),
                  })}
                </Button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* Department Details Modal */}
      {detailModalData &&
        createPortal(
          <div
            className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center bg-[#101820]/65 backdrop-blur-xs p-0 sm:p-4"
            role="dialog"
            aria-modal="true"
            onClick={() => setDetailModalData(null)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="bg-[var(--sheet)] border border-[var(--rule)] rounded-t-[8px] sm:rounded-[6px] w-full sm:w-[min(640px,calc(100vw-32px))] max-h-[95dvh] sm:max-h-[calc(100dvh-32px)] flex flex-col overflow-hidden shadow-2xl"
            >
              <div className="shrink-0 px-5 py-3.5 border-b border-[var(--rule)] bg-[var(--paper)]/70 flex items-start justify-between gap-2">
                <div>
                  <span className="font-mono text-xs font-bold text-[#254A40]">
                    {detailModalData.department.department_code}
                  </span>
                  <h3 className="text-base font-serif font-bold text-[var(--ink)]">
                    {t('deptMgmt.detailModalTitle', { name: detailModalData.department.department_name })}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setDetailModalData(null)}
                  className="p-1 text-[var(--ink-2)] hover:text-[var(--ink)] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4 space-y-4 text-xs">
                <p className="text-[var(--ink)]">{detailModalData.department.description || '—'}</p>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 p-3 bg-[var(--paper)] rounded border border-[var(--rule)]">
                  <div>
                    <span className="text-[10px] text-[var(--ink-2)] block">{t('deptMgmt.colStatus')}</span>
                    <strong>{detailModalData.department.status}</strong>
                  </div>
                  <div>
                    <span className="text-[10px] text-[var(--ink-2)] block">{t('adminDashboard.kpiTotal')}</span>
                    <strong className="font-mono">{detailModalData.stats.total_complaints}</strong>
                  </div>
                  <div>
                    <span className="text-[10px] text-[var(--ink-2)] block">{t('adminDashboard.kpiInProgress')}</span>
                    <strong className="font-mono">{detailModalData.stats.open_complaints}</strong>
                  </div>
                  <div>
                    <span className="text-[10px] text-[var(--ink-2)] block">{t('adminDashboard.kpiClosed')}</span>
                    <strong className="font-mono">{detailModalData.stats.closed_complaints}</strong>
                  </div>
                </div>
                <div>
                  <h4 className="font-semibold text-[var(--ink)] mb-2">
                    {t('deptMgmt.assignedWorkersList', { count: detailModalData.workers.length })}
                  </h4>
                  {detailModalData.workers.length === 0 ? (
                    <p className="text-[var(--ink-2)]">{t('deptMgmt.noWorkersInDept')}</p>
                  ) : (
                    <div className="space-y-1.5">
                      {detailModalData.workers.map((w) => (
                        <div
                          key={w.id}
                          className="p-2.5 bg-white border border-[var(--rule)] rounded flex items-center justify-between"
                        >
                          <div>
                            <div className="font-semibold text-[var(--ink)]">{w.full_name}</div>
                            <div className="font-mono text-[11px] text-[var(--ink-2)]">{w.email}</div>
                          </div>
                          <span className="font-mono text-[11px] text-[#254A40]">
                            {w.active_ticket_count || 0} active
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
              <div className="shrink-0 px-5 py-3 border-t border-[var(--rule)] bg-[var(--sheet)] flex justify-end">
                <Button size="sm" variant="outline" onClick={() => setDetailModalData(null)}>
                  {t('common.close')}
                </Button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* Worker Department Assignment Modal */}
      {workerAssignModal &&
        createPortal(
          <div
            className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center bg-[#101820]/65 backdrop-blur-xs p-0 sm:p-4"
            role="dialog"
            aria-modal="true"
            onClick={() => !submittingWorkerAssign && setWorkerAssignModal(null)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="bg-[var(--sheet)] border border-[var(--rule)] rounded-t-[8px] sm:rounded-[6px] w-full sm:w-[min(460px,calc(100vw-32px))] max-h-[95dvh] sm:max-h-[calc(100dvh-32px)] flex flex-col overflow-hidden shadow-2xl"
            >
              <div className="shrink-0 px-5 py-3.5 border-b border-[var(--rule)] bg-[var(--paper)]/70 flex items-start justify-between gap-2">
                <h3 className="text-base font-serif font-bold text-[var(--ink)]">
                  {t('deptMgmt.assignWorkerModalTitle', { name: workerAssignModal.full_name })}
                </h3>
                <button
                  type="button"
                  onClick={() => setWorkerAssignModal(null)}
                  className="p-1 text-[var(--ink-2)] hover:text-[var(--ink)] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <form onSubmit={handleWorkerAssignSubmit} className="flex flex-col flex-1 min-h-0">
                <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4 space-y-3 text-xs">
                  {workerAssignError && (
                    <div className="p-2.5 bg-[var(--brick)]/10 border border-[var(--brick)]/30 rounded-[4px] text-[var(--brick)]">
                      {workerAssignError}
                    </div>
                  )}
                  <div>
                    <label className="block font-semibold text-[var(--ink)] mb-1">
                      {t('deptMgmt.selectActiveDept')} <span className="text-[var(--brick)]">*</span>
                    </label>
                    <select
                      value={workerTargetDept}
                      onChange={(e) => setWorkerTargetDept(e.target.value)}
                      className="w-full px-3 py-2 bg-[var(--sheet)] border border-[var(--rule)] rounded-[4px] text-[var(--ink)]"
                      required
                    >
                      {activeDepartments.map((d) => (
                        <option key={d.id} value={d.department_code}>
                          {d.department_code} — {d.department_name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="shrink-0 px-5 py-3 border-t border-[var(--rule)] bg-[var(--sheet)] flex justify-end gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setWorkerAssignModal(null)}
                    disabled={submittingWorkerAssign}
                  >
                    {t('common.cancel')}
                  </Button>
                  <Button
                    type="submit"
                    variant="primary"
                    size="sm"
                    loading={submittingWorkerAssign}
                    disabled={submittingWorkerAssign || activeDepartments.length === 0}
                  >
                    {t('deptMgmt.confirmWorkerAssignBtn')}
                  </Button>
                </div>
              </form>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
