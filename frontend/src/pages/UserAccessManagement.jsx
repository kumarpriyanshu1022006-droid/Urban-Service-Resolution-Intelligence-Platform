import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { createPortal } from 'react-dom';
import {
  Users,
  UserPlus,
  Search,
  Eye,
  Power,
  KeyRound,
  Edit3,
  ArrowRight,
  RefreshCw,
  X,
  AlertTriangle
} from 'lucide-react';
import Card from '../components/ui/Card';
import Button from '../components/ui/Button';
import Notice from '../components/ui/Notice';
import SectionHeader from '../components/ui/SectionHeader';
import StatusBadge from '../components/ui/StatusBadge';
import {
  fetchAdminCitizens,
  fetchAdminCitizenDetail,
  updateCitizenStatus,
  resetCitizenPassword,
  fetchAdminWorkers,
  createStaffWorker,
  updateStaffWorker,
  updateStaffWorkerStatus,
  resetStaffWorkerPassword,
  assignWorkerDepartment,
  fetchDepartments
} from '../services/api';
import { useLanguage } from '../i18n';

export default function UserAccessManagement() {
  const { t } = useLanguage();
  const [activeTab, setActiveTab] = useState('citizens'); // 'citizens' | 'staff'

  // Citizens state
  const [citizens, setCitizens] = useState([]);
  const [citSearch, setCitSearch] = useState('');
  const [citStatusFilter, setCitStatusFilter] = useState('ALL');
  const [citizenDetail, setCitizenDetail] = useState(null);

  // Staff state
  const [workers, setWorkers] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [staffSearch, setStaffSearch] = useState('');
  const [staffDeptFilter, setStaffDeptFilter] = useState('ALL');

  const [loading, setLoading] = useState(true);
  const [successMsg, setSuccessMsg] = useState(null);
  const [errorMsg, setErrorMsg] = useState(null);

  // Modals
  const [tempCredModal, setTempCredModal] = useState(null); // { email, tempPassword, title }
  const [confirmStatusModal, setConfirmStatusModal] = useState(null); // { type: 'citizen'|'staff', user }
  const [submittingStatus, setSubmittingStatus] = useState(false);

  const [workerFormModal, setWorkerFormModal] = useState(null); // null | { mode: 'add'|'edit', worker }
  const [workerForm, setWorkerForm] = useState({ full_name: '', email: '', phone: '', department_code: '' });
  const [workerFormError, setWorkerFormError] = useState(null);
  const [submittingWorkerForm, setSubmittingWorkerForm] = useState(false);

  const [assignDeptModal, setAssignDeptModal] = useState(null);
  const [targetDeptCode, setTargetDeptCode] = useState('');
  const [submittingAssignDept, setSubmittingAssignDept] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    const [citRes, wRes, dRes] = await Promise.all([
      fetchAdminCitizens({ search: citSearch, status: citStatusFilter }),
      fetchAdminWorkers(),
      fetchDepartments({ activeOnly: true }),
    ]);
    if (citRes.success) setCitizens(citRes.data || []);
    else setErrorMsg(citRes.error || t('common.unknownError'));
    if (wRes.success && wRes.data) setWorkers(wRes.data.workers || []);
    if (dRes.success) setDepartments(dRes.data || []);
    setLoading(false);
  }, [citSearch, citStatusFilter, t]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const filteredWorkers = useMemo(() => {
    const q = staffSearch.trim().toLowerCase();
    return workers.filter((w) => {
      if (staffDeptFilter === 'UNASSIGNED' && w.department) return false;
      if (staffDeptFilter !== 'ALL' && staffDeptFilter !== 'UNASSIGNED' && (w.department || '').toUpperCase() !== staffDeptFilter.toUpperCase()) return false;
      if (q) {
        const hay = `${w.full_name} ${w.email} ${w.department || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [workers, staffSearch, staffDeptFilter]);

  const handleViewCitizen = async (cit) => {
    const res = await fetchAdminCitizenDetail(cit.id);
    if (res.success && res.data) {
      setCitizenDetail(res.data);
    } else {
      setErrorMsg(res.error || t('common.unknownError'));
    }
  };

  const handleConfirmToggleStatus = async () => {
    if (!confirmStatusModal) return;
    const { type, user } = confirmStatusModal;
    setSubmittingStatus(true);
    const nextActive = !user.is_active;
    const res =
      type === 'citizen'
        ? await updateCitizenStatus(user.id, nextActive)
        : await updateStaffWorkerStatus(user.id, nextActive);
    setSubmittingStatus(false);
    setConfirmStatusModal(null);
    if (res.success) {
      setSuccessMsg(res.data?.message || 'Status updated.');
      loadAll();
    } else {
      setErrorMsg(res.error || t('common.unknownError'));
    }
  };

  const handleResetPassword = async (type, user) => {
    setErrorMsg(null);
    const res =
      type === 'citizen'
        ? await resetCitizenPassword(user.id)
        : await resetStaffWorkerPassword(user.id);
    if (res.success && res.data?.temporary_password) {
      setTempCredModal({
        title: t('adminControl.tempPasswordTitle'),
        email: user.email,
        tempPassword: res.data.temporary_password,
      });
      loadAll();
    } else {
      setErrorMsg(res.error || t('common.unknownError'));
    }
  };

  const openAddWorker = () => {
    setWorkerFormModal({ mode: 'add', worker: null });
    setWorkerForm({
      full_name: '',
      email: '',
      phone: '',
      department_code: departments[0]?.department_code || '',
    });
    setWorkerFormError(null);
  };

  const openEditWorker = (w) => {
    setWorkerFormModal({ mode: 'edit', worker: w });
    setWorkerForm({
      full_name: w.full_name || '',
      email: w.email || '',
      phone: w.phone || '',
      department_code: w.department || '',
    });
    setWorkerFormError(null);
  };

  const handleSubmitWorkerForm = async (e) => {
    e.preventDefault();
    setWorkerFormError(null);
    setSubmittingWorkerForm(true);
    if (workerFormModal.mode === 'add') {
      const res = await createStaffWorker({
        full_name: workerForm.full_name.trim(),
        email: workerForm.email.trim(),
        phone: workerForm.phone.trim() || null,
        department_code: workerForm.department_code || null,
      });
      setSubmittingWorkerForm(false);
      if (res.success && res.data) {
        setWorkerFormModal(null);
        setTempCredModal({
          title: t('adminControl.workerCreatedTitle'),
          email: res.data.email,
          tempPassword: res.data.temporary_password,
        });
        loadAll();
      } else {
        setWorkerFormError(res.error || t('common.unknownError'));
      }
    } else {
      const res = await updateStaffWorker(workerFormModal.worker.id, {
        full_name: workerForm.full_name.trim(),
        email: workerForm.email.trim(),
        phone: workerForm.phone.trim() || null,
      });
      setSubmittingWorkerForm(false);
      if (res.success) {
        setWorkerFormModal(null);
        setSuccessMsg(res.data?.message || 'Worker updated.');
        loadAll();
      } else {
        setWorkerFormError(res.error || t('common.unknownError'));
      }
    }
  };

  const handleAssignDeptSubmit = async (e) => {
    e.preventDefault();
    if (!assignDeptModal || !targetDeptCode) return;
    setSubmittingAssignDept(true);
    const res = await assignWorkerDepartment(assignDeptModal.id, targetDeptCode);
    setSubmittingAssignDept(false);
    if (res.success) {
      setSuccessMsg(res.data?.message || 'Department updated.');
      setAssignDeptModal(null);
      loadAll();
    } else {
      setErrorMsg(res.error || t('common.unknownError'));
    }
  };

  return (
    <div className="space-y-6">
      <SectionHeader
        index="08"
        title={t('adminControl.uamTitle')}
        subtitle={t('adminControl.uamSubtitle')}
        action={
          <div className="flex items-center gap-2">
            <Button size="sm" variant="outline" onClick={loadAll}>
              <RefreshCw className="w-3.5 h-3.5 mr-1" />
              {t('common.refresh')}
            </Button>
            {activeTab === 'staff' && (
              <Button size="sm" variant="primary" onClick={openAddWorker}>
                <UserPlus className="w-3.5 h-3.5 mr-1" />
                {t('adminControl.createWorkerBtn')}
              </Button>
            )}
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
          {errorMsg}
        </Notice>
      )}

      {/* Sub-Tabs */}
      <div className="flex border-b border-[var(--rule)] gap-6 text-sm overflow-x-auto">
        <button
          type="button"
          onClick={() => setActiveTab('citizens')}
          className={`pb-3 font-medium flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 ${
            activeTab === 'citizens'
              ? 'border-b-2 border-[#254A40] text-[#254A40]'
              : 'text-[#68716A] hover:text-[#252C29]'
          }`}
        >
          <Users className="w-4 h-4" />
          <span>{t('adminControl.tabCitizens')} ({citizens.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('staff')}
          className={`pb-3 font-medium flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 ${
            activeTab === 'staff'
              ? 'border-b-2 border-[#254A40] text-[#254A40]'
              : 'text-[#68716A] hover:text-[#252C29]'
          }`}
        >
          <UserPlus className="w-4 h-4" />
          <span>{t('adminControl.tabStaff')} ({workers.length})</span>
        </button>
      </div>

      {/* TAB A: CITIZEN MANAGEMENT */}
      {activeTab === 'citizens' && (
        <Card
          title={t('adminControl.tabCitizens')}
          headerAction={
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[var(--ink-2)] absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={citSearch}
                  onChange={(e) => setCitSearch(e.target.value)}
                  placeholder={t('adminControl.searchUsersPlaceholder')}
                  className="text-xs pl-8 pr-3 py-1.5 bg-[var(--sheet)] border border-[var(--rule)] rounded-[4px] w-56 text-[var(--ink)]"
                />
              </div>
              <select
                value={citStatusFilter}
                onChange={(e) => setCitStatusFilter(e.target.value)}
                className="text-xs px-2.5 py-1.5 bg-[var(--sheet)] border border-[var(--rule)] rounded-[4px] text-[var(--ink)]"
              >
                <option value="ALL">{t('deptMgmt.filterAll')}</option>
                <option value="active">{t('deptMgmt.filterActive')}</option>
                <option value="inactive">{t('deptMgmt.filterInactive')}</option>
              </select>
            </div>
          }
        >
          {loading ? (
            <div className="py-10 text-center text-xs text-[var(--ink-2)]">{t('common.loading')}</div>
          ) : citizens.length === 0 ? (
            <div className="py-10 text-center text-xs text-[var(--ink-2)]">{t('adminControl.noRecords')}</div>
          ) : (
            <div className="overflow-x-auto -mx-5 -my-5">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-[var(--rule)] bg-[var(--paper)] text-[var(--ink-2)]">
                    <th className="px-5 py-3 font-semibold">{t('authModal.fullNameLabel')}</th>
                    <th className="px-3 py-3 font-semibold">{t('authModal.emailLabel')}</th>
                    <th className="px-3 py-3 font-semibold">{t('deptMgmt.colStatus')}</th>
                    <th className="px-3 py-3 font-semibold text-right">{t('adminControl.colComplaintsTotal')}</th>
                    <th className="px-3 py-3 font-semibold text-right">{t('adminControl.kpiResolved')}</th>
                    <th className="px-3 py-3 font-semibold text-right">{t('adminControl.kpiPending')}</th>
                    <th className="px-3 py-3 font-semibold text-right">{t('adminControl.colRewards')}</th>
                    <th className="px-5 py-3 font-semibold text-right">{t('deptMgmt.colActions')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--rule)]">
                  {citizens.map((cit) => (
                    <tr key={cit.id} className="hover:bg-[var(--paper)]/60">
                      <td className="px-5 py-3">
                        <div className="font-semibold text-[var(--ink)]">{cit.full_name}</div>
                        <div className="font-mono text-[10px] text-[var(--ink-2)]">{(cit.created_at || '').slice(0, 10)}</div>
                      </td>
                      <td className="px-3 py-3 font-mono text-[var(--ink-2)]">{cit.email}</td>
                      <td className="px-3 py-3">
                        <span className={`px-2 py-0.5 rounded text-[10px] font-semibold ${cit.is_active ? 'bg-[#367454]/15 text-[#367454]' : 'bg-[#B4483E]/15 text-[#B4483E]'}`}>
                          {cit.is_active ? t('deptMgmt.filterActive') : t('deptMgmt.filterInactive')}
                        </span>
                      </td>
                      <td className="px-3 py-3 text-right font-mono">{cit.total_complaints}</td>
                      <td className="px-3 py-3 text-right font-mono text-[#367454]">{cit.resolved_complaints}</td>
                      <td className="px-3 py-3 text-right font-mono text-[#8B5A06]">{cit.pending_complaints}</td>
                      <td className="px-3 py-3 text-right font-mono font-semibold text-[#254A40]">{cit.reward_points}</td>
                      <td className="px-5 py-3 text-right whitespace-nowrap">
                        <div className="flex items-center justify-end gap-1.5">
                          <Button size="xs" variant="ghost" onClick={() => handleViewCitizen(cit)}>
                            <Eye className="w-3 h-3 mr-1" /> {t('deptMgmt.viewBtn')}
                          </Button>
                          <Button size="xs" variant="outline" onClick={() => handleResetPassword('citizen', cit)}>
                            <KeyRound className="w-3 h-3 mr-1" /> {t('adminControl.resetPwBtn')}
                          </Button>
                          <Button
                            size="xs"
                            variant={cit.is_active ? 'ghost' : 'primary'}
                            onClick={() => setConfirmStatusModal({ type: 'citizen', user: cit })}
                          >
                            <Power className="w-3 h-3 mr-1" />
                            {cit.is_active ? t('deptMgmt.deactivateBtn') : t('deptMgmt.activateBtn')}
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

      {/* TAB B: STAFF / WORKER MANAGEMENT */}
      {activeTab === 'staff' && (
        <Card
          title={t('adminControl.tabStaff')}
          headerAction={
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[var(--ink-2)] absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={staffSearch}
                  onChange={(e) => setStaffSearch(e.target.value)}
                  placeholder={t('adminControl.searchUsersPlaceholder')}
                  className="text-xs pl-8 pr-3 py-1.5 bg-[var(--sheet)] border border-[var(--rule)] rounded-[4px] w-56 text-[var(--ink)]"
                />
              </div>
              <select
                value={staffDeptFilter}
                onChange={(e) => setStaffDeptFilter(e.target.value)}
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
            </div>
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
                    <th className="px-3 py-3 font-semibold">{t('authModal.emailLabel')}</th>
                    <th className="px-3 py-3 font-semibold">{t('staffWorkspace.departmentLabel')}</th>
                    <th className="px-3 py-3 font-semibold">{t('deptMgmt.colStatus')}</th>
                    <th className="px-3 py-3 font-semibold text-right">{t('citizenUpgrade.adminActiveCases')}</th>
                    <th className="px-3 py-3 font-semibold text-right">{t('citizenUpgrade.adminClosedCases')}</th>
                    <th className="px-5 py-3 font-semibold text-right">{t('deptMgmt.colActions')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--rule)]">
                  {filteredWorkers.map((w) => (
                    <tr key={w.id} className="hover:bg-[var(--paper)]/60">
                      <td className="px-5 py-3">
                        <div className="font-semibold text-[var(--ink)]">{w.full_name}</div>
                        <div className="font-mono text-[10px] text-[var(--ink-2)]">{(w.created_at || '').slice(0, 10)}</div>
                      </td>
                      <td className="px-3 py-3 font-mono text-[var(--ink-2)]">{w.email}</td>
                      <td className="px-3 py-3">
                        {w.department ? (
                          <span className="font-mono font-bold text-[#254A40]">{w.department}</span>
                        ) : (
                          <span className="px-2 py-0.5 rounded bg-[#C59A52]/20 text-[#8F6A2A] text-[10px] font-semibold">
                            {t('deptMgmt.unassignedBadge')}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-3">
                        <span className={`px-2 py-0.5 rounded text-[10px] font-semibold ${w.is_active ? 'bg-[#367454]/15 text-[#367454]' : 'bg-[#B4483E]/15 text-[#B4483E]'}`}>
                          {w.is_active ? t('deptMgmt.filterActive') : t('deptMgmt.filterInactive')}
                        </span>
                      </td>
                      <td className="px-3 py-3 text-right font-mono text-[#8B5A06]">{w.active_ticket_count || 0}</td>
                      <td className="px-3 py-3 text-right font-mono text-[#367454]">{w.closed_ticket_count || 0}</td>
                      <td className="px-5 py-3 text-right whitespace-nowrap">
                        <div className="flex items-center justify-end gap-1.5">
                          <Button size="xs" variant="outline" onClick={() => openEditWorker(w)}>
                            <Edit3 className="w-3 h-3 mr-1" /> {t('deptMgmt.editBtn')}
                          </Button>
                          <Button
                            size="xs"
                            variant="outline"
                            onClick={() => {
                              setAssignDeptModal(w);
                              setTargetDeptCode(w.department || departments[0]?.department_code || '');
                            }}
                          >
                            <ArrowRight className="w-3 h-3 mr-1" /> {t('deptMgmt.assignWorkerBtn')}
                          </Button>
                          <Button size="xs" variant="ghost" onClick={() => handleResetPassword('staff', w)}>
                            <KeyRound className="w-3 h-3 mr-1" /> {t('adminControl.resetPwBtn')}
                          </Button>
                          <Button
                            size="xs"
                            variant={w.is_active ? 'ghost' : 'primary'}
                            onClick={() => setConfirmStatusModal({ type: 'staff', user: w })}
                          >
                            <Power className="w-3 h-3 mr-1" />
                            {w.is_active ? t('deptMgmt.deactivateBtn') : t('deptMgmt.activateBtn')}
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

      {/* Citizen Profile Modal */}
      {citizenDetail &&
        createPortal(
          <div className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center bg-[#101820]/65 p-0 sm:p-4" onClick={() => setCitizenDetail(null)}>
            <div onClick={(e) => e.stopPropagation()} className="bg-[var(--sheet)] border border-[var(--rule)] rounded-t-[8px] sm:rounded-[6px] w-full sm:w-[min(700px,calc(100vw-32px))] max-h-[95dvh] sm:max-h-[calc(100dvh-32px)] flex flex-col overflow-hidden shadow-2xl">
              <div className="shrink-0 px-5 py-3.5 border-b border-[var(--rule)] bg-[var(--paper)]/70 flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-base font-serif font-bold text-[var(--ink)]">{citizenDetail.citizen.full_name}</h3>
                  <p className="font-mono text-xs text-[var(--ink-2)]">{citizenDetail.citizen.email}</p>
                </div>
                <button type="button" onClick={() => setCitizenDetail(null)} className="p-1 text-[var(--ink-2)] cursor-pointer"><X className="w-4 h-4" /></button>
              </div>
              <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4 space-y-4 text-xs">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 p-3 bg-[var(--paper)] border border-[var(--rule)] rounded">
                  <div><span className="text-[10px] text-[var(--ink-2)] block">{t('deptMgmt.colStatus')}</span><strong>{citizenDetail.citizen.is_active ? t('deptMgmt.filterActive') : t('deptMgmt.filterInactive')}</strong></div>
                  <div><span className="text-[10px] text-[var(--ink-2)] block">{t('adminControl.colRewards')}</span><strong className="font-mono">{citizenDetail.rewards.total_points}</strong></div>
                  <div><span className="text-[10px] text-[var(--ink-2)] block">{t('authModal.phoneLabel')}</span><strong className="font-mono">{citizenDetail.citizen.phone || '—'}</strong></div>
                  <div><span className="text-[10px] text-[var(--ink-2)] block">{t('adminControl.lastLoginLabel')}</span><strong className="font-mono">{citizenDetail.citizen.last_login_at || '—'}</strong></div>
                </div>
                <div>
                  <h4 className="font-semibold text-[var(--ink)] mb-2">{t('adminControl.citizenComplaintsHistory')} ({citizenDetail.complaints.length})</h4>
                  {citizenDetail.complaints.length === 0 ? (
                    <p className="text-[var(--ink-2)]">{t('adminControl.noRecords')}</p>
                  ) : (
                    <div className="space-y-2">
                      {citizenDetail.complaints.map((c) => (
                        <div key={c.reference_no} className="p-2.5 bg-white border border-[var(--rule)] rounded flex items-center justify-between gap-2">
                          <div>
                            <div className="font-mono font-bold text-[#254A40]">{c.reference_no}</div>
                            <div className="text-[var(--ink)]">{c.problem} — {c.incident_address}</div>
                          </div>
                          <StatusBadge status={c.status} />
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
              <div className="shrink-0 px-5 py-3 border-t border-[var(--rule)] bg-[var(--sheet)] flex justify-end">
                <Button size="sm" variant="outline" onClick={() => setCitizenDetail(null)}>{t('common.close')}</Button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* One-time Temporary Credential Modal */}
      {tempCredModal &&
        createPortal(
          <div className="fixed inset-0 z-[110] flex items-center justify-center bg-[#101820]/70 p-4" onClick={() => setTempCredModal(null)}>
            <div onClick={(e) => e.stopPropagation()} className="bg-[var(--sheet)] border border-[var(--rule)] rounded-[6px] max-w-md w-full p-5 space-y-4 shadow-2xl text-xs">
              <h3 className="text-base font-serif font-bold text-[var(--ink)]">{tempCredModal.title}</h3>
              <p className="text-[var(--ink-2)]">{t('adminControl.tempPasswordNote')}</p>
              <div className="p-3 bg-[var(--paper)] border border-[var(--rule)] rounded space-y-1.5 font-mono">
                <div><strong>Email:</strong> {tempCredModal.email}</div>
                <div><strong>Temporary Password:</strong> <span className="text-[#254A40] font-bold select-all">{tempCredModal.tempPassword}</span></div>
              </div>
              <div className="flex justify-end">
                <Button size="sm" variant="primary" onClick={() => setTempCredModal(null)}>{t('common.close')}</Button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* Confirm Activate/Deactivate Modal */}
      {confirmStatusModal &&
        createPortal(
          <div className="fixed inset-0 z-[100] flex items-center justify-center bg-[#101820]/65 p-4" onClick={() => !submittingStatus && setConfirmStatusModal(null)}>
            <div onClick={(e) => e.stopPropagation()} className="bg-[var(--sheet)] border border-[var(--rule)] rounded-[6px] max-w-md w-full p-5 space-y-4 shadow-2xl text-xs">
              <h3 className="text-base font-serif font-bold text-[var(--ink)]">
                {confirmStatusModal.user.is_active ? t('deptMgmt.deactivateBtn') : t('deptMgmt.activateBtn')}: {confirmStatusModal.user.full_name}
              </h3>
              <p className="text-[var(--ink-2)]">{t('adminControl.confirmAccountStatusDesc')}</p>
              <div className="flex justify-end gap-2">
                <Button size="sm" variant="outline" onClick={() => setConfirmStatusModal(null)} disabled={submittingStatus}>{t('common.cancel')}</Button>
                <Button size="sm" variant="primary" loading={submittingStatus} disabled={submittingStatus} onClick={handleConfirmToggleStatus}>
                  {confirmStatusModal.user.is_active ? t('deptMgmt.deactivateBtn') : t('deptMgmt.activateBtn')}
                </Button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* Create / Edit Worker Modal */}
      {workerFormModal &&
        createPortal(
          <div className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center bg-[#101820]/65 p-0 sm:p-4" onClick={() => !submittingWorkerForm && setWorkerFormModal(null)}>
            <div onClick={(e) => e.stopPropagation()} className="bg-[var(--sheet)] border border-[var(--rule)] rounded-t-[8px] sm:rounded-[6px] w-full sm:w-[min(480px,calc(100vw-32px))] max-h-[95dvh] sm:max-h-[calc(100dvh-32px)] flex flex-col overflow-hidden shadow-2xl">
              <div className="shrink-0 px-5 py-3.5 border-b border-[var(--rule)] bg-[var(--paper)]/70 flex items-center justify-between">
                <h3 className="text-base font-serif font-bold text-[var(--ink)]">
                  {workerFormModal.mode === 'add' ? t('adminControl.createWorkerBtn') : t('adminControl.editWorkerTitle')}
                </h3>
                <button type="button" onClick={() => setWorkerFormModal(null)} className="p-1 cursor-pointer"><X className="w-4 h-4" /></button>
              </div>
              <form onSubmit={handleSubmitWorkerForm} className="flex flex-col flex-1 min-h-0">
                <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4 space-y-3 text-xs">
                  {workerFormError && (
                    <div className="p-2.5 bg-[var(--brick)]/10 border border-[var(--brick)]/30 rounded text-[var(--brick)] flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 shrink-0" /><span>{workerFormError}</span>
                    </div>
                  )}
                  <div>
                    <label className="block font-semibold mb-1">{t('authModal.fullNameLabel')} *</label>
                    <input type="text" value={workerForm.full_name} onChange={(e) => setWorkerForm((p) => ({ ...p, full_name: e.target.value }))} className="w-full px-3 py-2 bg-[var(--sheet)] border border-[var(--rule)] rounded" required />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">{t('authModal.emailLabel')} *</label>
                    <input type="email" value={workerForm.email} onChange={(e) => setWorkerForm((p) => ({ ...p, email: e.target.value }))} className="w-full px-3 py-2 bg-[var(--sheet)] border border-[var(--rule)] rounded" required />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">{t('authModal.phoneLabel')}</label>
                    <input type="tel" value={workerForm.phone} onChange={(e) => setWorkerForm((p) => ({ ...p, phone: e.target.value }))} className="w-full px-3 py-2 bg-[var(--sheet)] border border-[var(--rule)] rounded" />
                  </div>
                  {workerFormModal.mode === 'add' && (
                    <div>
                      <label className="block font-semibold mb-1">{t('deptMgmt.selectActiveDept')}</label>
                      <select value={workerForm.department_code} onChange={(e) => setWorkerForm((p) => ({ ...p, department_code: e.target.value }))} className="w-full px-3 py-2 bg-[var(--sheet)] border border-[var(--rule)] rounded">
                        <option value="">— {t('staffWorkspace.unassigned')} —</option>
                        {departments.map((d) => (
                          <option key={d.id} value={d.department_code}>{d.department_code} — {d.department_name}</option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>
                <div className="shrink-0 px-5 py-3 border-t border-[var(--rule)] bg-[var(--sheet)] flex justify-end gap-2">
                  <Button type="button" size="sm" variant="outline" onClick={() => setWorkerFormModal(null)}>{t('common.cancel')}</Button>
                  <Button type="submit" size="sm" variant="primary" loading={submittingWorkerForm} disabled={submittingWorkerForm}>{t('deptMgmt.saveChangesBtn')}</Button>
                </div>
              </form>
            </div>
          </div>,
          document.body
        )}

      {/* Assign Worker Department Modal */}
      {assignDeptModal &&
        createPortal(
          <div className="fixed inset-0 z-[100] flex items-center justify-center bg-[#101820]/65 p-4" onClick={() => !submittingAssignDept && setAssignDeptModal(null)}>
            <div onClick={(e) => e.stopPropagation()} className="bg-[var(--sheet)] border border-[var(--rule)] rounded-[6px] max-w-md w-full p-5 space-y-4 shadow-2xl text-xs">
              <h3 className="text-base font-serif font-bold text-[var(--ink)]">{t('deptMgmt.assignWorkerModalTitle', { name: assignDeptModal.full_name })}</h3>
              <form onSubmit={handleAssignDeptSubmit} className="space-y-3">
                <select value={targetDeptCode} onChange={(e) => setTargetDeptCode(e.target.value)} className="w-full px-3 py-2 bg-[var(--sheet)] border border-[var(--rule)] rounded" required>
                  {departments.map((d) => (
                    <option key={d.id} value={d.department_code}>{d.department_code} — {d.department_name}</option>
                  ))}
                </select>
                <div className="flex justify-end gap-2">
                  <Button type="button" size="sm" variant="outline" onClick={() => setAssignDeptModal(null)}>{t('common.cancel')}</Button>
                  <Button type="submit" size="sm" variant="primary" loading={submittingAssignDept} disabled={submittingAssignDept || departments.length === 0}>{t('deptMgmt.confirmWorkerAssignBtn')}</Button>
                </div>
              </form>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
