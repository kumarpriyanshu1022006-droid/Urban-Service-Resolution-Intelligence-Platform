import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  Legend
} from 'recharts';
import {
  ShieldCheck,
  AlertTriangle,
  RefreshCw,
  ArrowRight,
  UserPlus,
  Check,
  RotateCcw,
  Sliders,
  AlertCircle,
  Link2,
  XCircle,
  MapPin,
  Eye,
  ExternalLink,
  Camera,
  X,
  FileText
} from 'lucide-react';
import Card from '../components/ui/Card';
import Button from '../components/ui/Button';
import Notice from '../components/ui/Notice';
import AuthenticatedImage from '../components/ui/AuthenticatedImage';
import LocationComparisonMap from '../components/ui/LocationComparisonMap';
import VoiceInput from '../components/ui/VoiceInput';
import SectionHeader from '../components/ui/SectionHeader';
import StatusBadge from '../components/ui/StatusBadge';
import EvidencePlate from '../components/ui/EvidencePlate';
import {
  fetchOperationalAnalytics,
  fetchOperationalComplaints,
  fetchOperationalComplaintDetail,
  fetchDepartments,
  fetchStaffList,
  assignOperationalComplaint,
  updateOperationalStatus,
  updateOperationalPriority,
  fetchDuplicateReviewQueue,
  reviewDuplicateCandidate,
  verifyComplaintResolution,
  fetchCategoryMappings
} from '../services/api';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../i18n';

export default function AdminDashboard({ onNavigate }) {
  const { user } = useAuth();
  const { t, tStatus } = useLanguage();
  const [analytics, setAnalytics] = useState(null);
  const [complaints, setComplaints] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [categoryMappings, setCategoryMappings] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [successMsg, setSuccessMsg] = useState(null);

  // Filters
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [deptFilter, setDeptFilter] = useState('ALL');
  const [search, setSearch] = useState('');

  // Modals
  // 1. Assignment Modal
  const [assignModalCase, setAssignModalCase] = useState(null);
  const [assignDept, setAssignDept] = useState('DSNY');
  const [assignStaffId, setAssignStaffId] = useState('');
  const [assignPriority, setAssignPriority] = useState('Medium');
  const [assignPriorityReason, setAssignPriorityReason] = useState('');
  const [assignNotes, setAssignNotes] = useState('');
  const [submittingAssign, setSubmittingAssign] = useState(false);
  const [modalEligibleStaff, setModalEligibleStaff] = useState([]);
  const [loadingEligibleStaff, setLoadingEligibleStaff] = useState(false);

  // 2. Direct Priority Override / Escalation Modal
  const [priorityModalCase, setPriorityModalCase] = useState(null);
  const [newPriority, setNewPriority] = useState('High');
  const [priorityReason, setPriorityReason] = useState('');
  const [priorityError, setPriorityError] = useState(null);
  const [submittingPriority, setSubmittingPriority] = useState(false);

  // 3. Reopen Modal
  const [reopenCase, setReopenCase] = useState(null);
  const [reopenReason, setReopenReason] = useState('');
  const [reopenError, setReopenError] = useState(null);
  const [submittingReopen, setSubmittingReopen] = useState(false);

  // 4. Duplicate Review Queue
  const [activeTab, setActiveTab] = useState('roster'); // 'roster' | 'verification' | 'duplicates'
  const [duplicateList, setDuplicateList] = useState([]);
  const [dupFilter, setDupFilter] = useState('PENDING'); // 'PENDING' | 'LINKED' | 'DISMISSED' | 'ALL'
  const [dupModalItem, setDupModalItem] = useState(null);
  const [dupModalAction, setDupModalAction] = useState('LINK'); // 'LINK' | 'DISMISS'
  const [dupModalReason, setDupModalReason] = useState('');
  const [dupError, setDupError] = useState(null);
  const [dupEvidencePreview, setDupEvidencePreview] = useState({ orig: [], dup: [], loading: false });
  const [submittingDupReview, setSubmittingDupReview] = useState(false);

  // 4b. Admin Full Complaint Details Modal (Admin-Only Citizen Info + Complete Record)
  const [adminDetailCase, setAdminDetailCase] = useState(null);
  const [adminDetailData, setAdminDetailData] = useState(null);
  const [loadingAdminDetail, setLoadingAdminDetail] = useState(false);
  const [adminDetailError, setAdminDetailError] = useState(null);

  // 5. Admin Verification Queue State
  const [verificationQueue, setVerificationQueue] = useState([]);
  const [verifyDeptFilter, setVerifyDeptFilter] = useState('ALL');
  const [verifySearch, setVerifySearch] = useState('');
  const [inspectingVerifyCase, setInspectingVerifyCase] = useState(null);
  const [verifyCaseDetail, setVerifyCaseDetail] = useState(null);
  const [loadingVerifyDetail, setLoadingVerifyDetail] = useState(false);
  const [verifyAction, setVerifyAction] = useState('APPROVE'); // 'APPROVE' | 'REJECT'
  const [verifyNotes, setVerifyNotes] = useState('');
  const [verifyRejectionReason, setVerifyRejectionReason] = useState('');
  const [verifyConfirmRequired, setVerifyConfirmRequired] = useState(false);
  const [submittingVerify, setSubmittingVerify] = useState(false);
  const [verifyError, setVerifyError] = useState(null);
  const [lightboxImage, setLightboxImage] = useState(null);
  const [lightboxZoom, setLightboxZoom] = useState(1);
  const assignBodyRef = useRef(null);
  const priorityBodyRef = useRef(null);
  const dupBodyRef = useRef(null);
  const adminDetailBodyRef = useRef(null);
  const reopenBodyRef = useRef(null);

  const hasOpenModal = Boolean(
    assignModalCase ||
      priorityModalCase ||
      reopenCase ||
      dupModalItem ||
      adminDetailCase ||
      inspectingVerifyCase ||
      lightboxImage
  );

  // Lock background page scroll and handle Escape key while any admin modal is open
  useEffect(() => {
    if (!hasOpenModal) return undefined;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (e) => {
      if (e.key !== 'Escape') return;
      if (lightboxImage) {
        setLightboxImage(null);
        setLightboxZoom(1);
      } else if (inspectingVerifyCase) {
        setInspectingVerifyCase(null);
      } else if (assignModalCase) {
        setAssignModalCase(null);
      } else if (priorityModalCase) {
        setPriorityModalCase(null);
      } else if (reopenCase) {
        setReopenCase(null);
      } else if (adminDetailCase) {
        setAdminDetailCase(null);
      } else if (dupModalItem) {
        setDupModalItem(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [
    hasOpenModal,
    lightboxImage,
    inspectingVerifyCase,
    assignModalCase,
    priorityModalCase,
    reopenCase,
    adminDetailCase,
    dupModalItem,
  ]);

  // Reset Assignment modal internal scroll position whenever opened
  useEffect(() => {
    if (assignModalCase && assignBodyRef.current) {
      assignBodyRef.current.scrollTop = 0;
    }
  }, [assignModalCase]);

  useEffect(() => {
    if (priorityModalCase && priorityBodyRef.current) {
      priorityBodyRef.current.scrollTop = 0;
    }
  }, [priorityModalCase]);

  useEffect(() => {
    if (dupModalItem && dupBodyRef.current) {
      dupBodyRef.current.scrollTop = 0;
    }
  }, [dupModalItem]);

  useEffect(() => {
    if (adminDetailCase && adminDetailBodyRef.current) {
      adminDetailBodyRef.current.scrollTop = 0;
    }
  }, [adminDetailCase]);

  useEffect(() => {
    if (reopenCase && reopenBodyRef.current) {
      reopenBodyRef.current.scrollTop = 0;
    }
  }, [reopenCase]);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);

    const [analyticsRes, complaintsRes, deptsRes, dupRes, verifyRes, mapRes] = await Promise.all([
      fetchOperationalAnalytics(),
      fetchOperationalComplaints({
        status: statusFilter !== 'ALL' ? statusFilter : undefined,
        department: deptFilter !== 'ALL' ? deptFilter : undefined,
        search: search.trim() ? search.trim() : undefined,
        limit: 100
      }),
      fetchDepartments(),
      fetchDuplicateReviewQueue(dupFilter),
      fetchOperationalComplaints({
        status: 'Resolved - Pending Verification',
        limit: 100
      }),
      fetchCategoryMappings()
    ]);

    if (analyticsRes.success) setAnalytics(analyticsRes.data);
    if (complaintsRes.success) setComplaints(complaintsRes.data?.complaints || []);
    if (deptsRes.success) setDepartments(deptsRes.data || []);
    if (dupRes.success) setDuplicateList(dupRes.data?.duplicates || []);
    if (verifyRes.success) setVerificationQueue(verifyRes.data?.complaints || []);
    if (mapRes.success) setCategoryMappings(mapRes.data || []);

    if (!analyticsRes.success && !complaintsRes.success) {
      setError(analyticsRes.error || complaintsRes.error || 'Failed to load administrative operations.');
    }
    setLoading(false);
  }, [statusFilter, deptFilter, search, dupFilter]);

  useEffect(() => {
    loadData();
  }, [loadData, user?.id]);

  // Dynamically fetch eligible officers for a selected municipal department
  const loadEligibleStaffForDept = async (dept, currentStaffId) => {
    setLoadingEligibleStaff(true);
    const res = await fetchStaffList(dept);
    if (res.success && res.data) {
      const eligible = res.data.filter((st) => st.department === dept && st.role === 'staff');
      setModalEligibleStaff(eligible);
      const isCurrentEligible = eligible.some((st) => String(st.id) === String(currentStaffId));
      if (!isCurrentEligible) {
        setAssignStaffId('');
      } else {
        setAssignStaffId(String(currentStaffId));
      }
    } else {
      setModalEligibleStaff([]);
      setAssignStaffId('');
    }
    setLoadingEligibleStaff(false);
  };

  // Open Assign Modal (refresh Active departments from DB so newly created departments appear immediately)
  const handleOpenAssign = async (item) => {
    setAssignModalCase(item);
    const [deptsRes, mapRes] = await Promise.all([
      fetchDepartments({ activeOnly: true }),
      fetchCategoryMappings()
    ]);
    const activeList = deptsRes.success ? deptsRes.data : departments.filter((d) => d.status === 'Active');
    if (deptsRes.success) {
      setDepartments(deptsRes.data || []);
    }
    const latestMappings = mapRes.success ? (mapRes.data || []) : categoryMappings;
    if (mapRes.success) {
      setCategoryMappings(latestMappings);
    }
    const mappedEntry = latestMappings.find(
      (m) => m.category_name?.toLowerCase() === (item.problem || '').toLowerCase() && m.department_status === 'Active'
    );
    const candidate = (!item.assigned_staff_id && mappedEntry?.department_code)
      ? mappedEntry.department_code
      : (item.assigned_department || item.agency || '');
    const isCandidateActive = activeList.some((d) => d.code === candidate);
    const initialDept = isCandidateActive ? candidate : (activeList[0]?.code || '');
    setAssignDept(initialDept);
    setAssignPriority(item.priority || item.suggested_priority || 'Medium');
    setAssignPriorityReason(item.priority_override_reason || '');
    setAssignNotes('');
    if (initialDept) {
      loadEligibleStaffForDept(initialDept, item.assigned_staff_id);
    } else {
      setModalEligibleStaff([]);
      setAssignStaffId('');
    }
  };

  // Department selector change handler (fetches eligible staff dynamically for new department)
  const handleAssignDeptChange = (newDept) => {
    setAssignDept(newDept);
    loadEligibleStaffForDept(newDept, assignStaffId);
  };

  // Submit Assignment
  const handleAssignSubmit = async (e) => {
    e.preventDefault();
    if (!assignModalCase) return;
    if (!assignDept || (!loadingEligibleStaff && modalEligibleStaff.length === 0)) {
      alert(t('adminDashboard.noDeptWorkersError'));
      return;
    }

    // Check if priority differs from suggested priority and require reason
    const isOverride = assignPriority !== (assignModalCase.suggested_priority || 'Medium');
    if (isOverride && !assignPriorityReason.trim()) {
      alert('A justification reason is mandatory when setting operational priority different from the rule-based recommendation.');
      return;
    }

    setSubmittingAssign(true);
    const res = await assignOperationalComplaint(assignModalCase.reference_no, {
      department: assignDept,
      staff_id: assignStaffId ? Number(assignStaffId) : null,
      priority: assignPriority,
      priority_reason: assignPriorityReason.trim() || undefined,
      notes: assignNotes.trim() || undefined
    });
    if (res.success) {
      setSuccessMsg(`Complaint ${assignModalCase.reference_no} assigned to ${assignDept}.`);
      setAssignModalCase(null);
      loadData();
    } else {
      alert(res.error || 'Assignment failed.');
    }
    setSubmittingAssign(false);
  };

  // Open Direct Priority Modal
  const handleOpenPriority = (item) => {
    setPriorityModalCase(item);
    setNewPriority(item.priority || 'Medium');
    setPriorityReason(item.priority_override_reason || '');
    setPriorityError(null);
  };

  // Submit Direct Priority Override
  const handlePrioritySubmit = async (e) => {
    e.preventDefault();
    if (!priorityModalCase) return;
    if (!priorityReason.trim()) {
      setPriorityError(t('adminDashboard.priorityReasonRequired'));
      return;
    }

    setSubmittingPriority(true);
    setPriorityError(null);
    const res = await updateOperationalPriority(priorityModalCase.reference_no, {
      priority: newPriority,
      reason: priorityReason.trim()
    });
    if (res.success) {
      setSuccessMsg(`Priority for complaint ${priorityModalCase.reference_no} updated to ${newPriority}.`);
      setPriorityModalCase(null);
      loadData();
    } else {
      setPriorityError(res.error || t('adminDashboard.priorityUpdateFailed'));
    }
    setSubmittingPriority(false);
  };

  // Admin Verification Handlers (Phase 3 Stage 3)
  const handleOpenVerifyModal = async (item) => {
    setInspectingVerifyCase(item);
    setVerifyAction('APPROVE');
    setVerifyNotes('');
    setVerifyRejectionReason('');
    setVerifyConfirmRequired(false);
    setVerifyError(null);
    setLoadingVerifyDetail(true);

    const res = await fetchOperationalComplaintDetail(item.reference_no);
    if (res.success && res.data) {
      setVerifyCaseDetail(res.data);
    } else {
      setVerifyCaseDetail(null);
      setVerifyError(res.error || 'Failed to load case completion details.');
    }
    setLoadingVerifyDetail(false);
  };

  const handleVerifySubmit = async (e) => {
    e.preventDefault();
    if (!inspectingVerifyCase) return;
    setVerifyError(null);

    if (verifyAction === 'REJECT') {
      const reason = verifyRejectionReason.trim();
      if (!reason || reason.length < 5) {
        setVerifyError('A mandatory rejection reason (minimum 5 characters) is required to request rework.');
        return;
      }
    }

    if (!verifyConfirmRequired) {
      setVerifyConfirmRequired(true);
      return;
    }

    setSubmittingVerify(true);
    const payload = {
      action: verifyAction,
      notes: verifyNotes.trim() || undefined,
      rejection_reason: verifyAction === 'REJECT' ? verifyRejectionReason.trim() : undefined
    };

    const res = await verifyComplaintResolution(inspectingVerifyCase.reference_no, payload);
    if (res.success) {
      setSuccessMsg(
        verifyAction === 'APPROVE'
          ? `Complaint ${inspectingVerifyCase.reference_no} verified and officially closed. Resolution duration logged.`
          : `Complaint ${inspectingVerifyCase.reference_no} rejected for rework and returned to assigned field officer.`
      );
      setInspectingVerifyCase(null);
      setVerifyCaseDetail(null);
      setVerifyConfirmRequired(false);
      loadData();
    } else {
      setVerifyError(res.error || 'Verification processing failed.');
      // If concurrent status change occurred, refresh the queue
      if (res.error && (res.error.toLowerCase().includes('status') || res.error.toLowerCase().includes('cannot verify'))) {
        loadData();
      }
    }
    setSubmittingVerify(false);
  };

  // Reopen Case
  const handleReopenSubmit = async (e) => {
    e.preventDefault();
    if (!reopenCase || !reopenReason.trim()) return;
    setSubmittingReopen(true);
    setReopenError(null);
    const res = await updateOperationalStatus(reopenCase.reference_no, {
      to_status: 'In Progress',
      comment: `Reopened by Admin: ${reopenReason.trim()}`
    });
    if (res.success) {
      setSuccessMsg(`Complaint ${reopenCase.reference_no} reopened to In Progress.`);
      setReopenCase(null);
      loadData();
    } else {
      setReopenError(res.error || 'Reopen failed.');
    }
    setSubmittingReopen(false);
  };

  // Open Complete Admin Complaint Details Modal
  const handleOpenAdminDetail = async (itemOrRef) => {
    const compObj = typeof itemOrRef === 'string' ? { reference_no: itemOrRef } : itemOrRef;
    if (!compObj?.reference_no) return;
    setAdminDetailCase(compObj);
    setAdminDetailData(null);
    setAdminDetailError(null);
    setLoadingAdminDetail(true);
    const res = await fetchOperationalComplaintDetail(compObj.reference_no);
    if (res.success && res.data) {
      setAdminDetailData(res.data);
    } else {
      setAdminDetailError(res.error || t('staffWorkspace.failedDetails'));
    }
    setLoadingAdminDetail(false);
  };

  // Open Duplicate Review Modal (and fetch evidence previews for both complaints)
  const handleOpenDuplicateModal = async (item, action) => {
    setDupModalItem(item);
    setDupModalAction(action);
    setDupError(null);
    setDupModalReason(
      action === 'LINK'
        ? `Confirmed duplicate report of canonical ticket ${item.original.reference_no}.`
        : 'Distinct incident occurring in vicinity.'
    );
    setDupEvidencePreview({ orig: [], dup: [], loading: true });
    const [origRes, dupRes] = await Promise.all([
      fetchOperationalComplaintDetail(item.original.reference_no),
      fetchOperationalComplaintDetail(item.duplicate.reference_no)
    ]);
    setDupEvidencePreview({
      orig: origRes.success ? (origRes.data?.before_evidence || origRes.data?.evidence || []) : [],
      dup: dupRes.success ? (dupRes.data?.before_evidence || dupRes.data?.evidence || []) : [],
      loading: false
    });
  };

  // Duplicate Review Action Handler (Link or Dismiss)
  const handleReviewDuplicateSubmit = async (e) => {
    e.preventDefault();
    if (!dupModalItem || !dupModalReason.trim()) return;
    setSubmittingDupReview(true);
    setDupError(null);
    const res = await reviewDuplicateCandidate(dupModalItem.id, {
      action: dupModalAction,
      reason: dupModalReason.trim()
    });
    if (res.success) {
      setSuccessMsg(
        dupModalAction === 'LINK'
          ? `Complaint ${dupModalItem.duplicate.reference_no} successfully linked as duplicate of ${dupModalItem.original.reference_no}.`
          : `Duplicate candidate match between ${dupModalItem.duplicate.reference_no} and ${dupModalItem.original.reference_no} dismissed.`
      );
      setDupModalItem(null);
      setDupModalReason('');
      loadData();
    } else {
      setDupError(res.error || 'Failed to process duplicate review.');
    }
    setSubmittingDupReview(false);
  };

  const filteredVerifyQueue = verificationQueue.filter((item) => {
    if (verifyDeptFilter !== 'ALL' && item.assigned_department !== verifyDeptFilter) return false;
    if (verifySearch.trim()) {
      const q = verifySearch.toLowerCase();
      const refMatch = (item.reference_no || '').toLowerCase().includes(q);
      const probMatch = (item.problem || '').toLowerCase().includes(q);
      const addrMatch = (item.incident_address || '').toLowerCase().includes(q);
      const staffMatch = (item.assigned_staff_name || '').toLowerCase().includes(q);
      if (!refMatch && !probMatch && !addrMatch && !staffMatch) return false;
    }
    return true;
  });

  const staffAndBoroughInsights = useMemo(() => {
    const staffMap = {};
    const boroughMap = {};
    complaints.forEach((c) => {
      if (c.assigned_staff_name) {
        if (!staffMap[c.assigned_staff_name]) {
          staffMap[c.assigned_staff_name] = { name: c.assigned_staff_name, dept: c.assigned_department || '—', active: 0, closed: 0 };
        }
        if (c.status === 'Closed') staffMap[c.assigned_staff_name].closed += 1;
        else staffMap[c.assigned_staff_name].active += 1;
      }
      const b = c.borough || 'Unmapped';
      boroughMap[b] = (boroughMap[b] || 0) + 1;
    });
    return {
      staff: Object.values(staffMap).sort((a, b) => (b.active + b.closed) - (a.active + a.closed)).slice(0, 6),
      boroughs: Object.entries(boroughMap).map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count).slice(0, 5),
    };
  }, [complaints]);

  return (
    <div className="space-y-6">
      {/* Header */}
      <SectionHeader
        index="06"
        title={t('citizenUpgrade.adminConsoleTitle')}
        subtitle={t('citizenUpgrade.adminConsoleSubtitle')}
        action={
          <div className="flex items-center gap-2">
            <Button size="sm" variant="outline" onClick={loadData}>
              <RefreshCw className="w-3.5 h-3.5 mr-1" />
              {t('common.refresh')}
            </Button>
            <Button
              size="sm"
              variant="primary"
              onClick={() => onNavigate && onNavigate('operational_analytics')}
            >
              {t('nav.operationalTelemetry')} <ArrowRight className="w-3.5 h-3.5 ml-1 inline" />
            </Button>
          </div>
        }
      />

      {successMsg && (
        <Notice variant="success" title="Action Completed">
          {successMsg}
        </Notice>
      )}

      {error && (
        <Notice variant="danger" title="Operational Error">
          {error}
        </Notice>
      )}

      {/* Typographic KPI Summary Row with Hairline Separators */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-px bg-[var(--rule)] border border-[var(--rule)] rounded-[2px] overflow-hidden">
        <div className="p-4 bg-[var(--sheet)]">
          <div className="font-mono text-[10px] uppercase tracking-wider text-[var(--ink-2)]">{t('adminDashboard.kpiTotal')}</div>
          <div className="font-serif text-2xl font-normal text-[var(--ink)] tabular-nums mt-1">{analytics?.total_complaints || 0}</div>
          <div className="font-mono text-[10px] text-[var(--ink-2)] mt-0.5">{t('common.all')}</div>
        </div>
        <div className="p-4 bg-[var(--sheet)]">
          <div className="font-mono text-[10px] uppercase tracking-wider text-[var(--ink-2)]">{t('adminDashboard.kpiUnassigned')}</div>
          <div className="font-serif text-2xl font-normal text-[#8B5A06] tabular-nums mt-1">{analytics?.unassigned_count || 0}</div>
          <div className="font-mono text-[10px] text-[var(--ink-2)] mt-0.5">{t('adminDashboard.assignBtn')}</div>
        </div>
        <div className="p-4 bg-[var(--sheet)]">
          <div className="font-mono text-[10px] uppercase tracking-wider text-[var(--ink-2)]">{t('adminDashboard.kpiInProgress')}</div>
          <div className="font-serif text-2xl font-normal text-[var(--survey-green)] tabular-nums mt-1">{analytics?.in_progress_count || 0}</div>
          <div className="font-mono text-[10px] text-[var(--ink-2)] mt-0.5">{tStatus('In Progress')}</div>
        </div>
        <div className="p-4 bg-[var(--sheet)]">
          <div className="font-mono text-[10px] uppercase tracking-wider text-[var(--ink-2)]">{tStatus('On Hold')}</div>
          <div className="font-serif text-2xl font-normal text-[var(--ink)] tabular-nums mt-1">{analytics?.on_hold_count || 0}</div>
          <div className="font-mono text-[10px] text-[var(--ink-2)] mt-0.5">{tStatus('On Hold')}</div>
        </div>
        <button
          type="button"
          onClick={() => setActiveTab('verification')}
          className="p-4 bg-[var(--sheet)] text-left hover:bg-[var(--paper)] transition-colors cursor-pointer"
        >
          <div className="font-mono text-[10px] uppercase tracking-wider text-[var(--survey-green)] flex items-center gap-1">
            <ShieldCheck className="w-3 h-3" />
            {t('adminDashboard.kpiPendingVerify')}
          </div>
          <div className="font-serif text-2xl font-normal text-[var(--survey-green)] tabular-nums mt-1">
            {verificationQueue.length || analytics?.pending_verification_count || 0}
          </div>
          <div className="font-mono text-[10px] text-[var(--survey-green)] underline mt-0.5">{t('adminDashboard.reviewVerifyBtn')}</div>
        </button>
        <div className="p-4 bg-[var(--sheet)]">
          <div className="font-mono text-[10px] uppercase tracking-wider text-[#B5452B]">{t('citizenUpgrade.adminOverdueSla')}</div>
          <div className="font-serif text-2xl font-normal text-[#B5452B] tabular-nums mt-1">{analytics?.overdue_count || 0}</div>
          <div className="font-mono text-[10px] text-[var(--ink-2)] mt-0.5">SLA</div>
        </div>
      </div>

      {/* View Switcher Tabs */}
      <div className="flex border-b border-[#DCDDD4] gap-4 sm:gap-6 text-sm pt-2 overflow-x-auto">
        <button
          type="button"
          onClick={() => setActiveTab('roster')}
          className={`pb-3 font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
            activeTab === 'roster'
              ? 'border-b-2 border-[#254A40] text-[#254A40]'
              : 'text-[#68716A] hover:text-[#252C29]'
          }`}
        >
          {t('adminDashboard.tabs.queue')} ({complaints.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('verification')}
          className={`pb-3 font-medium transition-colors flex items-center gap-2 cursor-pointer whitespace-nowrap shrink-0 ${
            activeTab === 'verification'
              ? 'border-b-2 border-[#254A40] text-[#254A40]'
              : 'text-[#68716A] hover:text-[#252C29]'
          }`}
        >
          <ShieldCheck className="w-4 h-4 text-[#8F6A2A]" />
          <span>{t('adminDashboard.tabs.verification')}</span>
          {verificationQueue.length > 0 ? (
            <span className="bg-[#8F6A2A] text-white text-[10px] font-bold px-1.5 py-0.2 rounded-full">
              {verificationQueue.length}
            </span>
          ) : (
            <span className="bg-[#ECEAE2] text-[#68716A] text-[10px] px-1.5 py-0.2 rounded-full">
              0
            </span>
          )}
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('duplicates')}
          className={`pb-3 font-medium transition-colors flex items-center gap-2 cursor-pointer whitespace-nowrap shrink-0 ${
            activeTab === 'duplicates'
              ? 'border-b-2 border-[#254A40] text-[#254A40]'
              : 'text-[#68716A] hover:text-[#252C29]'
          }`}
        >
          <span>{t('adminDashboard.tabs.duplicates')}</span>
          {duplicateList.filter((d) => d.review_status === 'PENDING').length > 0 ? (
            <span className="bg-[#B4483E] text-white text-[10px] font-bold px-1.5 py-0.2 rounded-full">
              {duplicateList.filter((d) => d.review_status === 'PENDING').length}
            </span>
          ) : (
            <span className="bg-[#ECEAE2] text-[#68716A] text-[10px] px-1.5 py-0.2 rounded-full">
              {duplicateList.length}
            </span>
          )}
        </button>
      </div>

      {/* VIEW 1: Operational Complaints Roster */}
      {activeTab === 'roster' && (
        <>
          {/* Department Analytics Chart + Staff & Geographic Hotspots */}
          {analytics?.department_stats && analytics.department_stats.length > 0 && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <Card
                title={t('citizenUpgrade.adminDeptChartTitle')}
                subtitle={t('citizenUpgrade.adminDeptChartSubtitle')}
                className="lg:col-span-7"
              >
                <div className="h-60 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={analytics.department_stats.map((d) => ({
                        name: d.department || 'Unassigned',
                        active: d.active_backlog,
                        closed: d.closed_cases,
                      }))}
                      margin={{ top: 8, right: 12, left: 0, bottom: 4 }}
                    >
                      <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#4A5560' }} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#4A5560' }} />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: '#FBFAF6',
                          border: '1px solid #D9D3C5',
                          fontSize: '12px',
                        }}
                      />
                      <Legend wrapperStyle={{ fontSize: '11px' }} />
                      <Bar dataKey="active" name={t('citizenUpgrade.adminActiveCases')} fill="#B97A0B" radius={[2, 2, 0, 0]} isAnimationActive={false} />
                      <Bar dataKey="closed" name={t('citizenUpgrade.adminClosedCases')} fill="#0F5C4D" radius={[2, 2, 0, 0]} isAnimationActive={false} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </Card>

              <Card
                title={t('citizenUpgrade.adminStaffWorkloadTitle')}
                subtitle={t('citizenUpgrade.adminStaffWorkloadSubtitle')}
                className="lg:col-span-5"
              >
                <div className="space-y-4 text-xs">
                  {staffAndBoroughInsights.boroughs.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {staffAndBoroughInsights.boroughs.map((b) => (
                        <span
                          key={b.name}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[2px] bg-[var(--paper)] border border-[var(--rule)] font-mono text-[11px] text-[var(--ink)]"
                        >
                          <MapPin className="w-3 h-3 text-[var(--survey-green)]" aria-hidden="true" />
                          <span>{b.name}:</span>
                          <strong className="text-[var(--survey-green)]">{b.count}</strong>
                        </span>
                      ))}
                    </div>
                  )}
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead>
                        <tr className="border-b border-[var(--rule)] text-[var(--ink-2)] bg-[var(--paper)]">
                          <th className="py-2 px-2 font-mono text-[10px] uppercase tracking-wider">{t('nav.staffWorkspace')}</th>
                          <th className="py-2 px-2 font-mono text-[10px] uppercase tracking-wider text-right">{t('citizenUpgrade.adminActiveCases')}</th>
                          <th className="py-2 px-2 font-mono text-[10px] uppercase tracking-wider text-right">{t('citizenUpgrade.adminClosedCases')}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--rule)]">
                        {staffAndBoroughInsights.staff.map((st) => (
                          <tr key={st.name}>
                            <td className="py-2 px-2">
                              <div className="font-medium text-[var(--ink)]">{st.name}</div>
                              <div className="font-mono text-[10px] text-[var(--ink-2)]">{st.dept}</div>
                            </td>
                            <td className="py-2 px-2 text-right font-mono text-[#8A5A00] font-semibold">{st.active}</td>
                            <td className="py-2 px-2 text-right font-mono text-[var(--survey-green)] font-semibold">{st.closed}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </Card>
            </div>
          )}

          {/* Department Backlog Table */}
      {analytics?.department_stats && analytics.department_stats.length > 0 && (
        <Card
          title="Departmental Workload & Backlog Summary"
          subtitle="Active cases distributed by municipal enforcement division"
        >
          <div className="overflow-x-auto -mx-5 -my-5">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-[#DCDDD4] bg-[#ECEAE2]/60 text-[#68716A]">
                  <th className="px-5 py-3 font-semibold">Department Division</th>
                  <th className="px-3 py-3 font-semibold">Total Cases</th>
                  <th className="px-3 py-3 font-semibold">Active Backlog</th>
                  <th className="px-3 py-3 font-semibold">Closed Cases</th>
                  <th className="px-5 py-3 font-semibold text-right">Operational Health</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#ECEAE2]">
                {analytics.department_stats.map((dept, idx) => (
                  <tr key={idx} className="hover:bg-[#F5F3ED]/80 transition-colors">
                    <td className="px-5 py-3 font-semibold text-[#252C29]">
                      {dept.department || 'Unassigned'}
                    </td>
                    <td className="px-3 py-3 tabular-nums text-[#68716A]">
                      {dept.total_cases}
                    </td>
                    <td className="px-3 py-3 tabular-nums font-semibold text-[#254A40]">
                      {dept.active_backlog}
                    </td>
                    <td className="px-3 py-3 tabular-nums text-[#68716A]">
                      {dept.closed_cases}
                    </td>
                    <td className="px-5 py-3 text-right">
                      <span className={`px-2 py-0.5 rounded text-[11px] font-medium ${
                        dept.active_backlog > 4
                          ? 'bg-[#B4483E]/10 text-[#B4483E]'
                          : 'bg-[#367454]/10 text-[#367454]'
                      }`}>
                        {dept.active_backlog > 4 ? 'High Load' : 'Normal'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* Main Operational Complaints Table */}
      <Card
        title="Active Operational Complaints Roster"
        subtitle="Manage assignments, monitor progress, and verify completions"
        headerAction={
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              placeholder="Search reference, address, issue..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="text-xs px-2.5 py-1.5 bg-white border border-[#DCDDD4] rounded-md text-[#252C29] w-48"
            />
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="text-xs px-2.5 py-1.5 bg-white border border-[#DCDDD4] rounded-md text-[#252C29]"
            >
              <option value="ALL">All Statuses</option>
              <option value="Submitted">Submitted (Unassigned)</option>
              <option value="Assigned">Assigned</option>
              <option value="In Progress">In Progress</option>
              <option value="On Hold">On Hold</option>
              <option value="Resolved - Pending Verification">Pending Verification</option>
              <option value="Closed">Closed</option>
            </select>
            <select
              value={deptFilter}
              onChange={(e) => setDeptFilter(e.target.value)}
              className="text-xs px-2.5 py-1.5 bg-white border border-[#DCDDD4] rounded-md text-[#252C29]"
            >
              <option value="ALL">All Departments</option>
              {departments.length > 0 ? (
                departments.map((d) => (
                  <option key={d.code} value={d.code}>{d.code} ({d.name})</option>
                ))
              ) : (
                <>
                  <option value="DSNY">DSNY (Sanitation)</option>
                  <option value="DOT">DOT (Transportation)</option>
                  <option value="NYPD">NYPD (Police)</option>
                  <option value="DEP">DEP (Environmental)</option>
                </>
              )}
            </select>
          </div>
        }
      >
        {loading ? (
          <div className="py-12 text-center text-xs text-[#68716A]">
            Loading operational complaints...
          </div>
        ) : complaints.length === 0 ? (
          <div className="py-12 text-center text-xs text-[#68716A]">
            No complaints found matching the active filters.
          </div>
        ) : (
          <div className="overflow-x-auto -mx-5 -my-5">
            <table className="w-full min-w-[1020px] text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-[#DCDDD4] bg-[#ECEAE2]/60 text-[#68716A]">
                  <th className="px-5 py-3 font-semibold w-[130px] whitespace-nowrap">Reference</th>
                  <th className="px-3 py-3 font-semibold w-[200px]">Issue Details</th>
                  <th className="px-3 py-3 font-semibold w-[170px]">Location</th>
                  <th className="px-3 py-3 font-semibold w-[160px]">Assigned Staff / Dept</th>
                  <th className="px-3 py-3 font-semibold w-[140px]">Operational Priority</th>
                  <th className="px-3 py-3 font-semibold w-[130px]">Status</th>
                  <th className="px-3 py-3 font-semibold w-[100px] whitespace-nowrap">AI Turnaround</th>
                  <th className="px-5 py-3 font-semibold text-right w-[190px] whitespace-nowrap">Admin Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#ECEAE2]">
                {complaints.map((item) => (
                  <tr key={item.id} className="hover:bg-[#F5F3ED]/80 transition-colors">
                    <td className="px-5 py-3 font-mono font-semibold text-[#254A40] whitespace-nowrap">
                      <button
                        onClick={() => onNavigate && onNavigate('track', item.reference_no)}
                        className="hover:underline text-left cursor-pointer"
                        title={`Track ${item.reference_no}`}
                      >
                        {item.reference_no}
                      </button>
                    </td>
                    <td className="px-3 py-3 font-medium text-[#252C29] max-w-[200px]">
                      <div className="truncate font-semibold" title={item.problem}>{item.problem}</div>
                      <div className="text-[11px] text-[#68716A] truncate" title={item.problem_detail}>{item.problem_detail}</div>
                    </td>
                    <td className="px-3 py-3 text-[#252C29] max-w-[190px]">
                      <div className="truncate" title={item.incident_address}>{item.incident_address}</div>
                      <div className="text-[11px] text-[#68716A] truncate">
                        {item.borough} {item.incident_zip}{item.location_type ? ` • ${item.location_type}` : ''}
                      </div>
                    </td>
                    <td className="px-3 py-3 text-[#252C29] max-w-[160px]">
                      <div className="font-semibold truncate">{item.assigned_department || 'Unassigned'}</div>
                      <div className="text-[11px] text-[#68716A] truncate" title={item.assigned_staff_name || 'Department Dispatch Queue'}>
                        {item.assigned_staff_name || 'Department Dispatch Queue'}
                      </div>
                    </td>
                    <td className="px-3 py-3">
                      <div>
                        <span className={`px-2 py-0.5 rounded text-[11px] font-semibold inline-block whitespace-nowrap ${
                          item.priority === 'Emergency'
                            ? 'bg-[#B4483E]/15 text-[#B4483E] border border-[#B4483E]/30'
                            : item.priority === 'High'
                            ? 'bg-[#C59A52]/15 text-[#8F6A2A] border border-[#C59A52]/30'
                            : 'bg-[#ECEAE2] text-[#68716A]'
                        }`}>
                          {item.priority}
                        </span>
                        {item.priority_override_reason && (
                          <span className="block text-[10px] text-[#8F6A2A] font-medium mt-0.5 truncate max-w-[130px]" title={item.priority_override_reason}>
                            Override: {item.priority_override_reason}
                          </span>
                        )}
                        <div className="text-[10px] text-[#68716A] mt-0.5 whitespace-nowrap">
                          Sugg: <span className="font-medium text-[#254A40]">{item.suggested_priority || 'Medium'}</span> <span className="text-[9px] text-[#68716A]">(Rule)</span>
                        </div>
                      </div>
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap">
                      <StatusBadge status={item.status} />
                    </td>
                    <td className="px-3 py-3 font-mono text-[#254A40] whitespace-nowrap">
                      ~{item.predicted_duration_hours ? item.predicted_duration_hours.toFixed(1) : '—'} hrs
                    </td>
                    <td className="px-5 py-3 text-right whitespace-nowrap">
                      <div className="flex items-center justify-end gap-1.5">
                        {/* View Full Details Button (Admin Only) */}
                        <Button
                          size="xs"
                          variant="ghost"
                          title={t('adminDashboard.viewFullDetailsBtn')}
                          onClick={() => handleOpenAdminDetail(item)}
                        >
                          <Eye className="w-3 h-3 mr-1 text-[#254A40]" />
                          {t('adminDashboard.viewFullDetailsBtn')}
                        </Button>

                        {/* Assign / Reassign Button */}
                        <Button
                          size="xs"
                          variant="outline"
                          onClick={() => handleOpenAssign(item)}
                        >
                          <UserPlus className="w-3 h-3 mr-1" />
                          {item.assigned_staff_id ? 'Reassign' : 'Assign'}
                        </Button>

                        {/* Adjust / Escalate Priority Button */}
                        <Button
                          size="xs"
                          variant="ghost"
                          title="Adjust or Escalate Priority"
                          onClick={() => handleOpenPriority(item)}
                        >
                          <Sliders className="w-3 h-3 mr-1 text-[#68716A]" />
                          Priority
                        </Button>

                        {/* Verify & Close for Resolved tickets */}
                        {item.status === 'Resolved - Pending Verification' && (
                          <Button
                            size="xs"
                            variant="primary"
                            onClick={() => handleOpenVerifyModal(item)}
                          >
                            <ShieldCheck className="w-3 h-3 mr-1" /> Inspect & Verify
                          </Button>
                        )}

                        {/* Reopen Button for Closed tickets */}
                        {item.status === 'Closed' && (
                          <Button
                            size="xs"
                            variant="ghost"
                            title={t('adminDashboard.reopenBtn')}
                            onClick={() => {
                              setReopenCase(item);
                              setReopenReason('');
                              setReopenError(null);
                            }}
                          >
                            <RotateCcw className="w-3 h-3 mr-1" />
                            {t('adminDashboard.reopenBtn')}
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
        </>
      )}

      {/* VIEW 2: Resolution Verification Queue */}
      {activeTab === 'verification' && (
        <Card
          title="Admin Resolution Verification & Quality Oversight"
          subtitle="Two-party verification console: Review field staff evidence photos, GPS telemetry, and work notes before official case closure"
          headerAction={
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={verifyDeptFilter}
                onChange={(e) => setVerifyDeptFilter(e.target.value)}
                className="text-xs px-2.5 py-1.5 bg-white border border-[#DCDDD4] rounded-lg text-[#252C29] focus:outline-none focus:border-[#254A40]"
              >
                <option value="ALL">All Departments</option>
                {departments.map((d) => (
                  <option key={d.code} value={d.code}>
                    {d.code} — {d.name}
                  </option>
                ))}
              </select>

              <input
                type="text"
                placeholder="Search ref, staff, address..."
                value={verifySearch}
                onChange={(e) => setVerifySearch(e.target.value)}
                className="text-xs px-3 py-1.5 bg-white border border-[#DCDDD4] rounded-lg text-[#252C29] placeholder-[#68716A] focus:outline-none focus:border-[#254A40] w-48 sm:w-60"
              />

              <Button size="xs" variant="outline" onClick={loadData}>
                <RefreshCw className="w-3.5 h-3.5" />
              </Button>
            </div>
          }
        >
          {loading ? (
            <div className="py-12 text-center text-xs text-[#68716A]">
              Loading resolution verification queue...
            </div>
          ) : filteredVerifyQueue.length === 0 ? (
            <div className="py-12 text-center text-xs text-[#68716A] space-y-1">
              <div className="font-semibold text-[#252C29]">All Completion Reports Verified</div>
              <p>No complaints are currently awaiting administrative review in this filter view.</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-[#DCDDD4] text-[#68716A] bg-[#ECEAE2]/40">
                    <th className="px-3 py-3 font-semibold">Complaint Ref</th>
                    <th className="px-3 py-3 font-semibold">Problem / Category</th>
                    <th className="px-3 py-3 font-semibold">Location</th>
                    <th className="px-3 py-3 font-semibold">Assigned Staff</th>
                    <th className="px-3 py-3 font-semibold">Field Completion Notes</th>
                    <th className="px-3 py-3 font-semibold">GPS Telemetry</th>
                    <th className="px-5 py-3 font-semibold text-right">Verification Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#ECEAE2]">
                  {filteredVerifyQueue.map((item) => (
                    <tr key={item.id} className="hover:bg-[#ECEAE2]/20 transition-colors">
                      <td className="px-3 py-3 font-mono font-bold text-[#254A40] whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => {
                            if (onNavigate) {
                              onNavigate('track', item.reference_no);
                            }
                          }}
                          className="hover:underline flex items-center gap-1 cursor-pointer text-left"
                          title="Open Public Resolution Tracker"
                        >
                          <span>{item.reference_no}</span>
                          <Eye className="w-3 h-3 text-[#68716A]" />
                        </button>
                        <div className="text-[10px] text-[#68716A] font-sans font-normal mt-0.5">
                          Reported: {item.created_at ? item.created_at.split(' ')[0] : '—'}
                        </div>
                      </td>
                      <td className="px-3 py-3 font-medium text-[#252C29] max-w-[200px]">
                        <div className="truncate font-semibold">{item.problem}</div>
                        <div className="text-[11px] text-[#68716A] truncate">{item.problem_detail}</div>
                      </td>
                      <td className="px-3 py-3 text-[#252C29] max-w-[180px]">
                        <div className="truncate">{item.incident_address}</div>
                        <div className="text-[11px] text-[#68716A] truncate">{item.borough} {item.incident_zip}</div>
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap">
                        <div className="font-medium text-[#252C29]">{item.assigned_staff_name || 'Assigned Officer'}</div>
                        <span className="text-[10px] px-1.5 py-0.2 rounded font-semibold bg-[#254A40]/10 text-[#254A40]">
                          {item.assigned_department || 'Operations'}
                        </span>
                      </td>
                      <td className="px-3 py-3 max-w-[220px]">
                        <div className="text-[#252C29] line-clamp-2 text-xs">
                          {item.resolution_notes || 'Field work reported completed.'}
                        </div>
                        {item.completion_details && (
                          <div className="text-[10px] text-[#68716A] truncate mt-0.5" title={item.completion_details}>
                            Details: {item.completion_details}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap text-[11px]">
                        {item.resolution_latitude ? (
                          <div className="flex flex-col text-[#252C29]">
                            <span className="font-mono">{item.resolution_latitude.toFixed(4)}, {item.resolution_longitude.toFixed(4)}</span>
                            <span className="text-[10px] text-[#68716A]">
                              ±{item.resolution_gps_accuracy || 5}m ({item.location_source || 'GPS'})
                            </span>
                          </div>
                        ) : (
                          <span className="text-[#68716A] italic">No GPS recorded</span>
                        )}
                      </td>
                      <td className="px-5 py-3 text-right whitespace-nowrap">
                        <Button
                          size="xs"
                          variant="primary"
                          onClick={() => handleOpenVerifyModal(item)}
                        >
                          <ShieldCheck className="w-3.5 h-3.5 mr-1" /> Inspect & Verify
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

      {/* VIEW 3: Duplicate Review Queue */}
      {activeTab === 'duplicates' && (
        <Card
          title="Cross-Citizen Duplicate Complaints & Linking Queue"
          subtitle="Audit candidate matches detected by address normalization and GPS proximity"
          headerAction={
            <div className="flex items-center gap-2">
              <span className="text-xs text-[#68716A]">Filter Status:</span>
              <select
                value={dupFilter}
                onChange={(e) => setDupFilter(e.target.value)}
                className="text-xs px-2.5 py-1.5 bg-white border border-[#DCDDD4] rounded-md text-[#252C29]"
              >
                <option value="PENDING">Pending Review</option>
                <option value="LINKED">Linked Duplicates</option>
                <option value="DISMISSED">Dismissed Matches</option>
                <option value="ALL">All Candidates</option>
              </select>
            </div>
          }
        >
          {loading ? (
            <div className="py-12 text-center text-xs text-[#68716A]">
              Loading duplicate candidate queue...
            </div>
          ) : duplicateList.length === 0 ? (
            <div className="py-12 text-center text-xs text-[#68716A]">
              No duplicate candidate records found matching filter "{dupFilter}".
            </div>
          ) : (
            <div className="overflow-x-auto -mx-5 -my-5">
              <table className="w-full min-w-[980px] text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-[#DCDDD4] bg-[#ECEAE2]/60 text-[#68716A]">
                    <th className="px-5 py-3 font-semibold w-[200px]">Match Detection</th>
                    <th className="px-3 py-3 font-semibold w-[280px]">Canonical Complaint (Original)</th>
                    <th className="px-3 py-3 font-semibold w-[280px]">Suspected Duplicate</th>
                    <th className="px-3 py-3 font-semibold w-[120px]">Review Status</th>
                    <th className="px-5 py-3 font-semibold text-right w-[160px]">Admin Review</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#ECEAE2]">
                  {duplicateList.map((item) => (
                    <tr key={item.id} className="hover:bg-[#F5F3ED]/80 transition-colors">
                      <td className="px-5 py-3 align-top">
                        <div className="space-y-1">
                          <span className={`inline-block px-2 py-0.5 rounded text-[10px] font-bold ${
                            item.match_tier === 'STRONG'
                              ? 'bg-[#B4483E]/10 text-[#B4483E]'
                              : 'bg-[#A26D14]/10 text-[#A26D14]'
                          }`}>
                            {item.match_tier} MATCH
                          </span>
                          <div className="text-[11px] text-[#68716A] leading-tight">
                            {item.match_reason}
                          </div>
                          {item.distance_meters !== null && item.distance_meters !== undefined && (
                            <div className="text-[11px] text-[#254A40] font-mono">
                              Distance: {item.distance_meters}m
                            </div>
                          )}
                        </div>
                      </td>

                      <td className="px-3 py-3 align-top">
                        <div className="space-y-1">
                          <div className="flex items-center gap-1.5">
                            <button
                              onClick={() => onNavigate && onNavigate('track', item.original.reference_no)}
                              className="font-mono font-bold text-[#254A40] hover:underline cursor-pointer"
                            >
                              {item.original.reference_no}
                            </button>
                            <span className="px-1.5 py-0.2 rounded text-[10px] font-medium bg-[#367454]/10 text-[#367454]">
                              {item.original.status}
                            </span>
                          </div>
                          <div className="font-medium text-[#252C29]">
                            {item.original.problem} — <span className="text-[#68716A] font-normal">{item.original.problem_detail}</span>
                          </div>
                          <div className="text-[#68716A] flex items-center gap-1">
                            <MapPin className="w-3 h-3 shrink-0" />
                            <span>{item.original.incident_address}, {item.original.borough}</span>
                          </div>
                          <div className="text-[10px] text-[#68716A]">
                            Reported: {item.original.created_at}
                          </div>
                        </div>
                      </td>

                      <td className="px-3 py-3 align-top">
                        <div className="space-y-1">
                          <div className="flex items-center gap-1.5">
                            <button
                              onClick={() => onNavigate && onNavigate('track', item.duplicate.reference_no)}
                              className="font-mono font-bold text-[#B4483E] hover:underline cursor-pointer"
                            >
                              {item.duplicate.reference_no}
                            </button>
                            <span className="px-1.5 py-0.2 rounded text-[10px] font-medium bg-[#367454]/10 text-[#367454]">
                              {item.duplicate.status}
                            </span>
                          </div>
                          <div className="font-medium text-[#252C29]">
                            {item.duplicate.problem} — <span className="text-[#68716A] font-normal">{item.duplicate.problem_detail}</span>
                          </div>
                          <div className="text-[#68716A] flex items-center gap-1">
                            <MapPin className="w-3 h-3 shrink-0" />
                            <span>{item.duplicate.incident_address}, {item.duplicate.borough}</span>
                          </div>
                          <div className="text-[10px] text-[#68716A]">
                            Reported: {item.duplicate.created_at}
                          </div>
                        </div>
                      </td>

                      <td className="px-3 py-3 align-top">
                        <div>
                          <span className={`inline-block px-2 py-0.5 rounded text-[11px] font-medium ${
                            item.review_status === 'LINKED'
                              ? 'bg-[#367454]/10 text-[#367454]'
                              : item.review_status === 'DISMISSED'
                              ? 'bg-[#68716A]/10 text-[#68716A]'
                              : 'bg-[#E5A83B]/20 text-[#A26D14]'
                          }`}>
                            {item.review_status}
                          </span>
                          {item.reviewed_at && (
                            <div className="text-[10px] text-[#68716A] mt-1">
                              By {item.reviewer_name || 'Admin'} on {item.reviewed_at.substring(0, 10)}
                            </div>
                          )}
                          {item.review_notes && (
                            <div className="text-[10px] italic text-[#68716A] mt-0.5 line-clamp-2">
                              "{item.review_notes}"
                            </div>
                          )}
                        </div>
                      </td>

                      <td className="px-5 py-3 align-top text-right">
                        {item.review_status === 'PENDING' ? (
                          <div className="flex items-center justify-end gap-1.5">
                            <Button
                              size="sm"
                              variant="outline"
                              className="text-[11px] px-2 py-1 text-[#254A40]"
                              onClick={() => handleOpenDuplicateModal(item, 'LINK')}
                            >
                              <Link2 className="w-3 h-3 mr-1" />
                              Link
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              className="text-[11px] px-2 py-1 text-[#68716A] hover:text-[#B4483E]"
                              onClick={() => handleOpenDuplicateModal(item, 'DISMISS')}
                            >
                              <XCircle className="w-3 h-3 mr-1" />
                              Dismiss
                            </Button>
                          </div>
                        ) : (
                          <span className="text-[11px] text-[#68716A]">
                            Finalized
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {/* Duplicate Link / Dismiss Justification Modal (Portaled, Sticky Header & Footer) */}
      {dupModalItem && createPortal(
        <div
          className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center bg-[#101820]/65 backdrop-blur-xs p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => !submittingDupReview && setDupModalItem(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-[var(--sheet)] border border-[var(--rule)] rounded-t-[8px] sm:rounded-[6px] w-full sm:w-[min(740px,calc(100vw-32px))] max-h-[95dvh] sm:max-h-[calc(100dvh-32px)] flex flex-col overflow-hidden shadow-2xl"
          >
            {/* Sticky Header */}
            <div className="shrink-0 px-5 py-3.5 border-b border-[var(--rule)] bg-[var(--paper)]/70 flex items-start justify-between gap-2">
              <div className="min-w-0">
                <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-[#8A5A00] block">
                  {t('adminDashboard.dupModalEyebrow')}
                </span>
                <h3 className="text-base font-serif font-bold text-[var(--ink)] truncate">
                  {dupModalAction === 'LINK'
                    ? t('adminDashboard.dupModalLinkTitle', { ref: dupModalItem.duplicate.reference_no })
                    : t('adminDashboard.dupModalDismissTitle', { ref: dupModalItem.duplicate.reference_no })}
                </h3>
              </div>
              <button
                type="button"
                aria-label={t('common.close')}
                onClick={() => setDupModalItem(null)}
                className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-[4px] text-[var(--ink-2)] hover:text-[var(--ink)] hover:bg-[var(--paper)] cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleReviewDuplicateSubmit} className="flex flex-col flex-1 min-h-0">
              {/* Scrollable Content */}
              <div ref={dupBodyRef} className="flex-1 min-h-0 overflow-y-auto px-5 py-4 space-y-4">
                {dupError && (
                  <div className="p-2.5 bg-[var(--brick)]/10 border border-[var(--brick)]/30 rounded-[4px] text-xs text-[var(--brick)] flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{dupError}</span>
                  </div>
                )}

                {/* Clear Linking Explanation */}
                <div className="p-3 bg-[var(--paper)] border border-[var(--rule)] rounded-[4px] text-xs text-[var(--ink)]">
                  {dupModalAction === 'LINK' ? (
                    <span>
                      Linking <strong className="font-mono text-[#B4483E]">{dupModalItem.duplicate.reference_no}</strong> as a duplicate of canonical complaint{' '}
                      <strong className="font-mono text-[#254A40]">{dupModalItem.original.reference_no}</strong>. Both records remain preserved and auditable.
                    </span>
                  ) : (
                    <span>
                      Dismissing the suspected duplicate relationship between{' '}
                      <strong className="font-mono text-[#B4483E]">{dupModalItem.duplicate.reference_no}</strong> and{' '}
                      <strong className="font-mono text-[#254A40]">{dupModalItem.original.reference_no}</strong>.
                    </span>
                  )}
                </div>

                {/* Duplicate Match Info */}
                <div className="p-2.5 bg-[#ECEAE2]/50 border border-[var(--rule)] rounded-[4px] text-xs flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="text-[10px] uppercase font-semibold text-[var(--ink-2)] block">{t('adminDashboard.dupMatchInfoLabel')}</span>
                    <span className="text-[var(--ink)]">{dupModalItem.match_reason || dupModalItem.match_tier || 'Automated similarity match'}</span>
                  </div>
                  {dupModalItem.distance_meters !== null && dupModalItem.distance_meters !== undefined && (
                    <span className="font-mono text-[11px] px-2 py-0.5 bg-white border border-[var(--rule)] rounded text-[#254A40]">
                      {dupModalItem.distance_meters}m
                    </span>
                  )}
                </div>

                {/* Side-by-Side Comparison Cards */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {/* Suspected Duplicate */}
                  <div className="p-3 bg-white border border-[#B4483E]/35 rounded-[4px] space-y-2 text-xs">
                    <div className="flex items-center justify-between gap-2 border-b border-[var(--rule)] pb-1.5">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-[#B4483E]">
                        {t('adminDashboard.dupSuspectedLabel')}
                      </span>
                      <span className="font-mono font-bold text-[#B4483E]">{dupModalItem.duplicate.reference_no}</span>
                    </div>
                    <div className="font-semibold text-[var(--ink)]">
                      {dupModalItem.duplicate.problem} — <span className="font-normal text-[var(--ink-2)]">{dupModalItem.duplicate.problem_detail}</span>
                    </div>
                    <div className="text-[11px] text-[var(--ink-2)] space-y-0.5">
                      <div><strong>{t('staffWorkspace.addressLabel')}:</strong> {dupModalItem.duplicate.incident_address}, {dupModalItem.duplicate.borough}</div>
                      <div><strong>{t('adminDashboard.locationTypeLabel')}:</strong> {dupModalItem.duplicate.location_type || '—'}</div>
                      <div><strong>Status / Priority:</strong> {dupModalItem.duplicate.status} • {dupModalItem.duplicate.priority}</div>
                      <div><strong>{t('staffWorkspace.reportedOnLabel')}:</strong> {dupModalItem.duplicate.created_at}</div>
                    </div>
                    {dupModalItem.duplicate.description && (
                      <p className="text-[11px] text-[var(--ink)] p-2 bg-[var(--paper)] rounded border border-[var(--rule)]">
                        {dupModalItem.duplicate.description}
                      </p>
                    )}
                    {dupEvidencePreview.dup.length > 0 && (
                      <div className="flex gap-1.5 overflow-x-auto pt-1">
                        {dupEvidencePreview.dup.map((ev) => (
                          <button
                            key={ev.id}
                            type="button"
                            onClick={() => setLightboxImage({ ...ev, _stageLabel: dupModalItem.duplicate.reference_no })}
                            className="w-14 h-14 shrink-0 rounded border border-[var(--rule)] overflow-hidden cursor-pointer"
                          >
                            <AuthenticatedImage evidenceId={ev.id} alt={ev.original_filename} className="w-full h-full object-cover" />
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Canonical / Original */}
                  <div className="p-3 bg-white border border-[#254A40]/35 rounded-[4px] space-y-2 text-xs">
                    <div className="flex items-center justify-between gap-2 border-b border-[var(--rule)] pb-1.5">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-[#254A40]">
                        {t('adminDashboard.dupOriginalLabel')}
                      </span>
                      <span className="font-mono font-bold text-[#254A40]">{dupModalItem.original.reference_no}</span>
                    </div>
                    <div className="font-semibold text-[var(--ink)]">
                      {dupModalItem.original.problem} — <span className="font-normal text-[var(--ink-2)]">{dupModalItem.original.problem_detail}</span>
                    </div>
                    <div className="text-[11px] text-[var(--ink-2)] space-y-0.5">
                      <div><strong>{t('staffWorkspace.addressLabel')}:</strong> {dupModalItem.original.incident_address}, {dupModalItem.original.borough}</div>
                      <div><strong>{t('adminDashboard.locationTypeLabel')}:</strong> {dupModalItem.original.location_type || '—'}</div>
                      <div><strong>Status / Priority:</strong> {dupModalItem.original.status} • {dupModalItem.original.priority}</div>
                      <div><strong>{t('staffWorkspace.reportedOnLabel')}:</strong> {dupModalItem.original.created_at}</div>
                    </div>
                    {dupModalItem.original.description && (
                      <p className="text-[11px] text-[var(--ink)] p-2 bg-[var(--paper)] rounded border border-[var(--rule)]">
                        {dupModalItem.original.description}
                      </p>
                    )}
                    {dupEvidencePreview.orig.length > 0 && (
                      <div className="flex gap-1.5 overflow-x-auto pt-1">
                        {dupEvidencePreview.orig.map((ev) => (
                          <button
                            key={ev.id}
                            type="button"
                            onClick={() => setLightboxImage({ ...ev, _stageLabel: dupModalItem.original.reference_no })}
                            className="w-14 h-14 shrink-0 rounded border border-[var(--rule)] overflow-hidden cursor-pointer"
                          >
                            <AuthenticatedImage evidenceId={ev.id} alt={ev.original_filename} className="w-full h-full object-cover" />
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                {/* Justification Reason */}
                <div>
                  <label htmlFor="dup-justification-input" className="block text-xs font-semibold text-[var(--ink)] mb-1">
                    {t('adminDashboard.dupJustificationLabel')} <span className="text-[var(--brick)]">*</span>
                  </label>
                  <textarea
                    id="dup-justification-input"
                    value={dupModalReason}
                    onChange={(e) => {
                      setDupModalReason(e.target.value);
                      setDupError(null);
                    }}
                    rows={2}
                    placeholder={t('adminDashboard.dupJustificationPlaceholder')}
                    className="w-full text-xs px-3 py-2 bg-[var(--sheet)] border border-[var(--rule)] rounded-[4px] text-[var(--ink)] focus:outline-none focus:border-[var(--survey-green)]"
                    required
                  />
                </div>
              </div>

              {/* Sticky Footer */}
              <div className="shrink-0 px-5 py-3 border-t border-[var(--rule)] bg-[var(--sheet)] flex justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setDupModalItem(null)}
                  disabled={submittingDupReview}
                >
                  {t('common.cancel')}
                </Button>
                <Button
                  type="submit"
                  variant={dupModalAction === 'LINK' ? 'primary' : 'outline'}
                  size="sm"
                  loading={submittingDupReview}
                  disabled={submittingDupReview}
                >
                  {submittingDupReview
                    ? t('adminDashboard.dupProcessingBtn')
                    : dupModalAction === 'LINK'
                    ? t('adminDashboard.dupConfirmLinkBtn')
                    : t('adminDashboard.dupConfirmDismissBtn')}
                </Button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

      {/* Admin Full Complaint Details Modal (Admin-Only Citizen Account Info + Complete Case Record) */}
      {adminDetailCase && createPortal(
        <div
          className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center bg-[#101820]/65 backdrop-blur-xs p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => setAdminDetailCase(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-[var(--sheet)] border border-[var(--rule)] rounded-t-[8px] sm:rounded-[6px] w-full sm:w-[min(820px,calc(100vw-32px))] max-h-[95dvh] sm:max-h-[calc(100dvh-32px)] flex flex-col overflow-hidden shadow-2xl"
          >
            {/* A. Sticky Header */}
            <div className="shrink-0 px-5 py-3.5 border-b border-[var(--rule)] bg-[var(--paper)]/70 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-[#254A40] block">
                  {t('adminDashboard.fullDetailsEyebrow')}
                </span>
                <div className="flex flex-wrap items-center gap-2 mt-0.5">
                  <span className="font-mono text-sm font-bold text-[#254A40]">
                    {(adminDetailData?.complaint || adminDetailCase).reference_no}
                  </span>
                  <StatusBadge status={(adminDetailData?.complaint || adminDetailCase).status} />
                  <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-[#ECEAE2] text-[#252C29]">
                    {(adminDetailData?.complaint || adminDetailCase).priority}
                  </span>
                </div>
                <h3 className="text-base font-serif font-bold text-[var(--ink)] mt-1 truncate">
                  {(adminDetailData?.complaint || adminDetailCase).problem}
                  {(adminDetailData?.complaint || adminDetailCase).problem_detail
                    ? ` — ${(adminDetailData?.complaint || adminDetailCase).problem_detail}`
                    : ''}
                </h3>
                <p className="text-[11px] text-[var(--ink-2)] truncate">
                  {(adminDetailData?.complaint || adminDetailCase).assigned_department || t('staffWorkspace.unassigned')} •{' '}
                  {(adminDetailData?.complaint || adminDetailCase).assigned_staff_name || t('staffWorkspace.unassigned')} •{' '}
                  {(adminDetailData?.complaint || adminDetailCase).created_at}
                </p>
              </div>
              <button
                type="button"
                aria-label={t('common.close')}
                onClick={() => setAdminDetailCase(null)}
                className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-[4px] text-[var(--ink-2)] hover:text-[var(--ink)] hover:bg-[var(--paper)] cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Scrollable Body */}
            <div ref={adminDetailBodyRef} className="flex-1 min-h-0 overflow-y-auto px-5 py-4 space-y-4">
              {loadingAdminDetail ? (
                <div className="py-10 text-center text-xs text-[var(--ink-2)]">
                  {t('staffWorkspace.loadingDetails')}
                </div>
              ) : adminDetailError ? (
                <div className="py-8 text-center text-xs text-[var(--brick)]">
                  {adminDetailError}
                </div>
              ) : adminDetailData?.complaint && (() => {
                const c = adminDetailData.complaint;
                const beforeList = adminDetailData.before_evidence || (adminDetailData.evidence || []).filter((e) => e.evidence_stage === 'CITIZEN_BEFORE');
                const afterList = adminDetailData.after_evidence || (adminDetailData.evidence || []).filter((e) => e.evidence_stage !== 'CITIZEN_BEFORE');
                const historyList = adminDetailData.history || [];

                return (
                  <>
                    {/* B. Citizen Information — ADMIN ONLY */}
                    <div className="p-3.5 bg-[#254A40]/5 border border-[#254A40]/25 rounded-[4px] space-y-2">
                      <h4 className="text-xs font-semibold text-[#254A40] uppercase tracking-wider">
                        {t('adminDashboard.citizenInfoTitle')}
                      </h4>
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                        <div>
                          <span className="text-[11px] text-[var(--ink-2)] block">{t('adminDashboard.citizenNameLabel')}</span>
                          <span className="font-semibold text-[var(--ink)]">{c.citizen_name || '—'}</span>
                        </div>
                        <div>
                          <span className="text-[11px] text-[var(--ink-2)] block">{t('adminDashboard.citizenIdLabel')}</span>
                          <span className="font-mono font-semibold text-[var(--ink)]">{c.citizen_id ?? '—'}</span>
                        </div>
                        <div>
                          <span className="text-[11px] text-[var(--ink-2)] block">{t('adminDashboard.citizenEmailLabel')}</span>
                          <span className="font-mono text-[var(--ink)] break-all">{c.citizen_email || '—'}</span>
                        </div>
                        <div>
                          <span className="text-[11px] text-[var(--ink-2)] block">{t('adminDashboard.citizenPhoneLabel')}</span>
                          <span className="font-mono text-[var(--ink)]">{c.citizen_phone || '—'}</span>
                        </div>
                      </div>
                    </div>

                    {/* C. Complete Complaint Information */}
                    <div className="space-y-2.5">
                      <h4 className="text-xs font-semibold text-[var(--ink)] uppercase tracking-wider">
                        {t('adminDashboard.complaintInfoTitle')}
                      </h4>
                      <div className="p-3 bg-white border border-[var(--rule)] rounded-[4px] text-xs text-[var(--ink)] leading-relaxed">
                        <span className="text-[11px] text-[var(--ink-2)] font-semibold block mb-1">
                          {t('staffWorkspace.citizenDescriptionLabel')}
                        </span>
                        {c.description || t('staffWorkspace.noDescription')}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 p-3.5 bg-[var(--paper)] rounded-[4px] border border-[var(--rule)] text-xs">
                        <div>
                          <span className="text-[11px] text-[var(--ink-2)] block">{t('staffWorkspace.departmentLabel')}</span>
                          <span className="font-semibold text-[var(--ink)]">{c.assigned_department || t('staffWorkspace.unassigned')}</span>
                        </div>
                        <div>
                          <span className="text-[11px] text-[var(--ink-2)] block">{t('adminDashboard.locationTypeLabel')}</span>
                          <span className="font-semibold text-[#254A40]">{c.location_type || '—'}</span>
                        </div>
                        <div>
                          <span className="text-[11px] text-[var(--ink-2)] block">{t('staffWorkspace.reportedOnLabel')}</span>
                          <span className="font-semibold font-mono text-[var(--ink)]">{c.created_at}</span>
                        </div>
                        <div>
                          <span className="text-[11px] text-[var(--ink-2)] block">{t('staffWorkspace.boroughLabel')}</span>
                          <span className="font-semibold text-[var(--ink)]">
                            {c.borough || '—'}{c.ward ? ` (${c.ward})` : ''}
                          </span>
                        </div>
                        <div>
                          <span className="text-[11px] text-[var(--ink-2)] block">{t('staffWorkspace.zipLabel')}</span>
                          <span className="font-semibold font-mono text-[var(--ink)]">{c.incident_zip || '—'}</span>
                        </div>
                        <div>
                          <span className="text-[11px] text-[var(--ink-2)] block">{t('staffWorkspace.aiEstimateLabel')}</span>
                          <span className="font-semibold font-mono text-[#254A40]">
                            ~{c.predicted_duration_hours ? c.predicted_duration_hours.toFixed(1) : '—'} hrs
                          </span>
                        </div>
                        <div className="sm:col-span-2 lg:col-span-3">
                          <span className="text-[11px] text-[var(--ink-2)] block">{t('staffWorkspace.addressLabel')}</span>
                          <span className="font-semibold text-[var(--ink)]">{c.incident_address || '—'}</span>
                        </div>
                        <div className="sm:col-span-2 lg:col-span-3 pt-2 border-t border-[var(--rule)]">
                          <span className="text-[11px] text-[var(--ink-2)] block mb-0.5">{t('staffWorkspace.gpsLabel')}</span>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-[var(--ink)]">
                              {c.latitude != null && c.longitude != null
                                ? `${Number(c.latitude).toFixed(5)}, ${Number(c.longitude).toFixed(5)}`
                                : t('staffWorkspace.notProvided')}
                            </span>
                            {c.location_source && (
                              <span className="px-1.5 py-0.5 rounded bg-white border border-[var(--rule)] font-mono text-[10px] text-[var(--ink-2)]">
                                {c.location_source}{c.gps_accuracy ? ` (±${Math.round(c.gps_accuracy)}m)` : ''}
                              </span>
                            )}
                            {c.latitude != null && c.longitude != null && (
                              <a
                                href={`https://www.google.com/maps/search/?api=1&query=${c.latitude},${c.longitude}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-[11px] font-mono font-semibold text-[var(--survey-green)] underline"
                              >
                                <ExternalLink className="w-3 h-3" /> {t('citizenUpgrade.openInMaps')}
                              </a>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* D. Citizen BEFORE Evidence */}
                    {beforeList.length > 0 && (
                      <div>
                        <h4 className="text-xs font-semibold text-[var(--ink)] mb-2 flex items-center justify-between">
                          <span>{t('staffWorkspace.citizenBeforePhotos', { count: beforeList.length })}</span>
                          <span className="text-[11px] text-[var(--ink-2)] font-normal">{t('common.view')}</span>
                        </h4>
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                          {beforeList.map((ev) => (
                            <EvidencePlate
                              key={ev.id}
                              evidence={ev}
                              stageLabel="BEFORE"
                              onClick={() => setLightboxImage({ ...ev, _stageLabel: 'CITIZEN BEFORE' })}
                            />
                          ))}
                        </div>
                      </div>
                    )}

                    {/* E. Work & Verification Information */}
                    <div className="space-y-3">
                      <h4 className="text-xs font-semibold text-[var(--ink)] uppercase tracking-wider">
                        {t('adminDashboard.workVerificationTitle')}
                      </h4>
                      <div className="p-3 bg-white border border-[var(--rule)] rounded-[4px] text-xs space-y-1.5">
                        <div className="flex flex-wrap justify-between gap-2 text-[11px] text-[var(--ink-2)]">
                          <span>
                            <strong>{t('staffWorkspace.assignedOfficerLabel')}:</strong> {c.assigned_staff_name || t('staffWorkspace.unassigned')}
                          </span>
                          {(c.resolved_at || c.updated_at) && (
                            <span className="font-mono">
                              <strong>{t('adminDashboard.workCompletedAtLabel')}:</strong> {c.resolved_at || c.updated_at}
                            </span>
                          )}
                        </div>
                        {c.resolution_notes && (
                          <div className="p-2.5 bg-[#367454]/10 border border-[#367454]/30 rounded-[4px] space-y-1">
                            <span className="font-semibold text-[#367454] block">{t('staffWorkspace.fieldCompletionReport')}</span>
                            <p className="text-[var(--ink)]">{c.resolution_notes}</p>
                            {c.completion_details && (
                              <p className="text-[11px] text-[var(--ink-2)]">
                                <strong>{t('staffWorkspace.techDetailsPrefix')}</strong> {c.completion_details}
                              </p>
                            )}
                          </div>
                        )}
                      </div>

                      {afterList.length > 0 && (
                        <div>
                          <h4 className="text-xs font-semibold text-[var(--ink)] mb-2 flex items-center justify-between">
                            <span>{t('staffWorkspace.workerAfterPhotos', { count: afterList.length })}</span>
                            <span className="text-[11px] text-[var(--ink-2)] font-normal">{t('common.view')}</span>
                          </h4>
                          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                            {afterList.map((ev) => (
                              <EvidencePlate
                                key={ev.id}
                                evidence={ev}
                                stageLabel="AFTER"
                                onClick={() => setLightboxImage({ ...ev, _stageLabel: 'WORKER AFTER' })}
                              />
                            ))}
                          </div>
                        </div>
                      )}

                      <div>
                        <h4 className="text-xs font-semibold text-[var(--ink)] mb-2">
                          {t('staffWorkspace.auditTimeline')}
                        </h4>
                        <div className="space-y-2">
                          {historyList.map((h) => (
                            <div key={h.id} className="p-2.5 bg-white border border-[var(--rule)] rounded-[4px] text-xs space-y-1">
                              <div className="flex items-center justify-between gap-2 text-[11px]">
                                <span className="font-semibold text-[#254A40]">{h.action}</span>
                                <span className="text-[var(--ink-2)] font-mono shrink-0">{h.created_at}</span>
                              </div>
                              {h.comment && <p className="text-[var(--ink)] text-[11px]">{h.comment}</p>}
                              <span className="text-[10px] text-[var(--ink-2)] block">
                                {h.actor_name} ({h.actor_role})
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>
                  </>
                );
              })()}
            </div>

            {/* Sticky Footer */}
            <div className="shrink-0 px-5 py-3 border-t border-[var(--rule)] bg-[var(--sheet)] flex flex-wrap items-center justify-end gap-2">
              {adminDetailData?.complaint && (
                <>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      const comp = adminDetailData.complaint;
                      setAdminDetailCase(null);
                      handleOpenAssign(comp);
                    }}
                  >
                    <UserPlus className="w-3.5 h-3.5 mr-1" />
                    {adminDetailData.complaint.assigned_staff_id ? 'Reassign' : 'Assign'}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      const comp = adminDetailData.complaint;
                      setAdminDetailCase(null);
                      handleOpenPriority(comp);
                    }}
                  >
                    <Sliders className="w-3.5 h-3.5 mr-1" />
                    Priority
                  </Button>
                  {adminDetailData.complaint.status === 'Resolved - Pending Verification' && (
                    <Button
                      size="sm"
                      variant="primary"
                      onClick={() => {
                        const comp = adminDetailData.complaint;
                        setAdminDetailCase(null);
                        handleOpenVerifyModal(comp);
                      }}
                    >
                      <ShieldCheck className="w-3.5 h-3.5 mr-1" />
                      Inspect & Verify
                    </Button>
                  )}
                </>
              )}
              <Button size="sm" variant="ghost" onClick={() => setAdminDetailCase(null)}>
                {t('common.close')}
              </Button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Assignment Modal rendered via Portal directly on document.body (immune to ancestor transforms) */}
      {assignModalCase && createPortal(
        <div
          className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center bg-[#101820]/65 backdrop-blur-xs p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => setAssignModalCase(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-[var(--sheet)] border border-[var(--rule)] rounded-t-[8px] sm:rounded-[6px] w-full sm:w-[min(560px,calc(100vw-32px))] max-h-[95dvh] sm:max-h-[calc(100dvh-32px)] flex flex-col overflow-hidden shadow-2xl"
          >
            {/* Fixed Modal Header */}
            <div className="shrink-0 px-5 py-3 border-b border-[var(--rule)] bg-[var(--paper)]/70 flex items-start justify-between gap-2">
              <div className="min-w-0">
                <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-[#8A5A00] block">
                  {t('citizenUpgrade.assignModalEyebrow')}
                </span>
                <h3 className="text-base font-serif font-bold text-[var(--ink)] truncate">
                  {t('adminDashboard.assignBtn')}: {assignModalCase.reference_no}
                </h3>
                <p className="text-xs text-[var(--ink-2)] truncate">
                  <strong>{assignModalCase.problem}</strong> ({assignModalCase.incident_address}, {assignModalCase.borough})
                </p>
                {assignModalCase.location_type && (
                  <p className="text-[11px] text-[var(--survey-green)] font-medium mt-0.5 truncate">
                    {t('adminDashboard.locationTypeLabel')}: {assignModalCase.location_type}
                  </p>
                )}
              </div>
              <button
                type="button"
                aria-label={t('common.close')}
                onClick={() => setAssignModalCase(null)}
                className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-[4px] text-[var(--ink-2)] hover:text-[var(--ink)] hover:bg-[var(--paper)] cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleAssignSubmit} className="flex flex-col flex-1 min-h-0">
              {/* Compact Content Area (only scrolls on very short viewports) */}
              <div ref={assignBodyRef} className="flex-1 min-h-0 overflow-y-auto px-5 py-3.5 space-y-3">
                {/* Department + Field Officer side-by-side on sm+ so all fields fit immediately */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="assign-dept-select" className="block text-xs font-semibold text-[var(--ink)] mb-1">
                      {t('citizenUpgrade.assignDeptLabel')} <span className="text-[var(--brick)]">*</span>
                    </label>
                    <select
                      id="assign-dept-select"
                      value={assignDept}
                      onChange={(e) => handleAssignDeptChange(e.target.value)}
                      className="w-full text-xs px-2.5 py-2 min-h-[38px] bg-[var(--sheet)] border border-[var(--rule)] rounded-[4px] text-[var(--ink)] focus:outline-none focus:border-[var(--survey-green)]"
                    >
                      {departments.filter((d) => d.status === 'Active').length > 0 ? (
                        departments
                          .filter((d) => d.status === 'Active')
                          .map((d) => (
                            <option key={d.code} value={d.code}>
                              {d.code} — {d.name} ({d.staff_count})
                            </option>
                          ))
                      ) : (
                        <option value="">{t('deptMgmt.noDeptsFound')}</option>
                      )}
                    </select>
                  </div>

                  <div>
                    <label htmlFor="assign-officer-select" className="block text-xs font-semibold text-[var(--ink)] mb-1">
                      {t('citizenUpgrade.assignOfficerLabel')} ({assignDept})
                    </label>
                    {loadingEligibleStaff ? (
                      <div className="py-2 px-2.5 min-h-[38px] bg-[var(--paper)] rounded-[4px] text-xs text-[var(--ink-2)] border border-[var(--rule)] flex items-center">
                        {t('common.loading')}
                      </div>
                    ) : (
                      <select
                        id="assign-officer-select"
                        value={assignStaffId}
                        onChange={(e) => setAssignStaffId(e.target.value)}
                        className="w-full text-xs px-2.5 py-2 min-h-[38px] bg-[var(--sheet)] border border-[var(--rule)] rounded-[4px] text-[var(--ink)] focus:outline-none focus:border-[var(--survey-green)]"
                      >
                        <option value="">{t('citizenUpgrade.assignQueueOption')} ({assignDept})</option>
                        {modalEligibleStaff.map((st) => (
                          <option key={st.id} value={st.id}>
                            {st.full_name} ({st.active_ticket_count || 0})
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                </div>

                {!loadingEligibleStaff && modalEligibleStaff.length === 0 && (
                  <div className="px-2.5 py-1.5 bg-[var(--brick)]/10 border border-[var(--brick)]/30 rounded-[4px] text-[11px] text-[var(--brick)]">
                    {t('adminDashboard.noDeptWorkersError')}
                  </div>
                )}

                <div className="p-2.5 bg-[var(--paper)] border border-[var(--rule)] rounded-[4px] space-y-2">
                  <div className="flex items-center justify-between text-xs gap-2">
                    <span className="text-[var(--ink-2)]">{t('citizenUpgrade.assignSuggestedLabel')}:</span>
                    <span className="font-semibold text-[var(--survey-green)] font-mono">
                      {assignModalCase.suggested_priority || 'Medium'}
                    </span>
                  </div>

                  <div>
                    <label htmlFor="assign-priority-select" className="block text-xs font-semibold text-[var(--ink)] mb-1">
                      {t('citizenUpgrade.assignPriorityLabel')}
                    </label>
                    <select
                      id="assign-priority-select"
                      value={assignPriority}
                      onChange={(e) => setAssignPriority(e.target.value)}
                      className="w-full text-xs px-2.5 py-2 min-h-[38px] bg-[var(--sheet)] border border-[var(--rule)] rounded-[4px] text-[var(--ink)] focus:outline-none focus:border-[var(--survey-green)]"
                    >
                      <option value="Low">Low Priority</option>
                      <option value="Medium">Medium Priority (Standard)</option>
                      <option value="High">High Priority</option>
                      <option value="Emergency">Emergency (Immediate Dispatch)</option>
                    </select>
                  </div>

                  {assignPriority !== (assignModalCase.suggested_priority || 'Medium') && (
                    <div>
                      <label htmlFor="assign-override-reason" className="block text-[11px] font-semibold text-[#8A5A00] mb-1">
                        {t('citizenUpgrade.assignOverrideLabel')} <span className="text-[var(--brick)]">*</span>
                      </label>
                      <input
                        id="assign-override-reason"
                        type="text"
                        value={assignPriorityReason}
                        onChange={(e) => setAssignPriorityReason(e.target.value)}
                        placeholder={t('citizenUpgrade.assignOverridePlaceholder')}
                        className="w-full text-xs px-2.5 py-1.5 bg-[var(--sheet)] border border-[var(--ochre)]/50 rounded-[4px] text-[var(--ink)]"
                        required
                      />
                    </div>
                  )}
                </div>

                <div>
                  <label htmlFor="assign-notes-input" className="block text-xs font-semibold text-[var(--ink)] mb-1">
                    {t('citizenUpgrade.assignNotesLabel')}
                  </label>
                  <VoiceInput
                    id="assign-notes-input"
                    name="assignNotes"
                    value={assignNotes}
                    onChange={(e) => setAssignNotes(e.target.value)}
                    rows={2}
                    placeholder={t('citizenUpgrade.assignNotesPlaceholder')}
                    ariaLabel={t('citizenUpgrade.assignNotesLabel')}
                  />
                </div>
              </div>

              {/* Fixed Modal Footer — Always Immediately Visible */}
              <div className="shrink-0 px-5 py-3 border-t border-[var(--rule)] bg-[var(--sheet)] flex justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setAssignModalCase(null)}
                  disabled={submittingAssign}
                >
                  {t('common.cancel')}
                </Button>
                <Button
                  type="submit"
                  variant="primary"
                  size="sm"
                  icon={UserPlus}
                  loading={submittingAssign}
                  disabled={submittingAssign || !assignDept || (!loadingEligibleStaff && modalEligibleStaff.length === 0)}
                >
                  {submittingAssign ? t('citizenUpgrade.assigningBtn') : t('citizenUpgrade.confirmAssignmentBtn')}
                </Button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

      {/* Priority Override & Escalation Modal (Centered Desktop / Bottom Sheet Mobile, Sticky Header & Footer) */}
      {priorityModalCase && createPortal(
        <div
          className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center bg-[#101820]/65 backdrop-blur-xs p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => !submittingPriority && setPriorityModalCase(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-[var(--sheet)] border border-[var(--rule)] rounded-t-[8px] sm:rounded-[6px] w-full sm:w-[min(520px,calc(100vw-32px))] max-h-[95dvh] sm:max-h-[calc(100dvh-32px)] flex flex-col overflow-hidden shadow-2xl"
          >
            {/* Sticky Header */}
            <div className="shrink-0 px-5 py-3.5 border-b border-[var(--rule)] bg-[var(--paper)]/70 flex items-start justify-between gap-2">
              <div className="min-w-0">
                <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-[#8A5A00] block">
                  {t('adminDashboard.priorityEyebrow')}
                </span>
                <h3 className="text-base font-serif font-bold text-[var(--ink)] truncate">
                  {t('adminDashboard.priorityModalTitle', { ref: priorityModalCase.reference_no })}
                </h3>
                <p className="text-xs text-[var(--ink-2)] truncate">
                  <strong>{priorityModalCase.problem}</strong> ({priorityModalCase.incident_address}{priorityModalCase.borough ? `, ${priorityModalCase.borough}` : ''})
                </p>
              </div>
              <button
                type="button"
                aria-label={t('common.close')}
                onClick={() => setPriorityModalCase(null)}
                className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-[4px] text-[var(--ink-2)] hover:text-[var(--ink)] hover:bg-[var(--paper)] cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handlePrioritySubmit} className="flex flex-col flex-1 min-h-0">
              {/* Scrollable Form Body */}
              <div ref={priorityBodyRef} className="flex-1 min-h-0 overflow-y-auto px-5 py-3.5 space-y-3">
                {priorityError && (
                  <div className="p-2.5 bg-[var(--brick)]/10 border border-[var(--brick)]/30 rounded-[4px] text-xs text-[var(--brick)] flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{priorityError}</span>
                  </div>
                )}

                {newPriority === 'Emergency' && (
                  <div className="p-3 bg-[var(--brick)]/10 border border-[var(--brick)]/30 rounded-[4px] text-xs text-[var(--brick)] space-y-1">
                    <div className="font-semibold flex items-center gap-1.5">
                      <AlertCircle className="w-4 h-4 shrink-0" />
                      {t('adminDashboard.emergencyProtocolTitle')}
                    </div>
                    <p className="text-[11px] text-[var(--ink)]">
                      {t('adminDashboard.emergencyProtocolDesc')}
                    </p>
                  </div>
                )}

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs p-2.5 bg-[var(--paper)] rounded-[4px] border border-[var(--rule)]">
                  <div>
                    <span className="text-[var(--ink-2)] block text-[10px]">{t('adminDashboard.currentPriorityLabel')}</span>
                    <span className="font-semibold text-[var(--ink)]">{priorityModalCase.priority}</span>
                  </div>
                  <div>
                    <span className="text-[var(--ink-2)] block text-[10px]">{t('adminDashboard.triageRecLabel')}</span>
                    <span className="font-semibold text-[var(--survey-green)]">{priorityModalCase.suggested_priority || 'Medium'}</span>
                  </div>
                  <div className="col-span-2 sm:col-span-1">
                    <span className="text-[var(--ink-2)] block text-[10px]">{t('adminDashboard.locationTypeLabel')}:</span>
                    <span className="font-semibold text-[var(--ink)]">{priorityModalCase.location_type || '—'}</span>
                  </div>
                </div>

                <div>
                  <label htmlFor="priority-level-select" className="block text-xs font-semibold text-[var(--ink)] mb-1">
                    {t('adminDashboard.newPriorityLabel')} <span className="text-[var(--brick)]">*</span>
                  </label>
                  <select
                    id="priority-level-select"
                    value={newPriority}
                    onChange={(e) => {
                      setNewPriority(e.target.value);
                      setPriorityError(null);
                    }}
                    className="w-full text-xs px-3 py-2 min-h-[40px] bg-[var(--sheet)] border border-[var(--rule)] rounded-[4px] text-[var(--ink)] focus:outline-none focus:border-[var(--survey-green)]"
                  >
                    <option value="Low">{t('adminDashboard.priorityLow')}</option>
                    <option value="Medium">{t('adminDashboard.priorityMedium')}</option>
                    <option value="High">{t('adminDashboard.priorityHigh')}</option>
                    <option value="Emergency">{t('adminDashboard.priorityEmergency')}</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="priority-reason-input" className="block text-xs font-semibold text-[var(--ink)] mb-1">
                    {t('adminDashboard.priorityReasonLabel')} <span className="text-[var(--brick)]">*</span>
                  </label>
                  <textarea
                    id="priority-reason-input"
                    value={priorityReason}
                    onChange={(e) => {
                      setPriorityReason(e.target.value);
                      setPriorityError(null);
                    }}
                    rows={2}
                    placeholder={t('adminDashboard.priorityReasonPlaceholder')}
                    className="w-full text-xs px-3 py-2 bg-[var(--sheet)] border border-[var(--rule)] rounded-[4px] text-[var(--ink)] focus:outline-none focus:border-[var(--survey-green)]"
                    required
                  />
                </div>
              </div>

              {/* Sticky Footer */}
              <div className="shrink-0 px-5 py-3 border-t border-[var(--rule)] bg-[var(--sheet)] flex justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setPriorityModalCase(null)}
                  disabled={submittingPriority}
                >
                  {t('common.cancel')}
                </Button>
                <Button
                  type="submit"
                  variant="primary"
                  size="sm"
                  icon={Sliders}
                  loading={submittingPriority}
                  disabled={submittingPriority}
                >
                  {submittingPriority ? t('adminDashboard.savingPriorityBtn') : t('adminDashboard.applyPriorityBtn')}
                </Button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

      {/* Reopen Modal with Sticky Footer (Portaled to document.body) */}
      {reopenCase && createPortal(
        <div
          className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center bg-[#101820]/65 backdrop-blur-xs p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => !submittingReopen && setReopenCase(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-[var(--sheet)] border border-[var(--rule)] rounded-t-[8px] sm:rounded-[6px] w-full sm:w-[min(480px,calc(100vw-32px))] max-h-[95dvh] sm:max-h-[calc(100dvh-32px)] flex flex-col overflow-hidden shadow-2xl"
          >
            <div className="shrink-0 px-5 py-3.5 border-b border-[var(--rule)] bg-[var(--paper)]/70 flex items-start justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-base font-serif font-bold text-[var(--ink)] truncate">
                  {t('adminDashboard.reopenModalTitle', { ref: reopenCase.reference_no })}
                </h3>
                <p className="text-xs text-[var(--ink-2)]">
                  {t('adminDashboard.reopenModalDesc')}
                </p>
              </div>
              <button
                type="button"
                aria-label={t('common.close')}
                onClick={() => setReopenCase(null)}
                className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-[4px] text-[var(--ink-2)] hover:text-[var(--ink)] hover:bg-[var(--paper)] cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleReopenSubmit} className="flex flex-col flex-1 min-h-0">
              <div ref={reopenBodyRef} className="flex-1 min-h-0 overflow-y-auto px-5 py-4 space-y-3.5">
                {reopenError && (
                  <div className="p-2.5 bg-[var(--brick)]/10 border border-[var(--brick)]/30 rounded-[4px] text-xs text-[var(--brick)] flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{reopenError}</span>
                  </div>
                )}
                <div>
                  <label htmlFor="reopen-reason-input" className="block text-xs font-semibold text-[var(--ink)] mb-1">
                    {t('adminDashboard.reopenReasonLabel')} <span className="text-[var(--brick)]">*</span>
                  </label>
                  <textarea
                    id="reopen-reason-input"
                    value={reopenReason}
                    onChange={(e) => {
                      setReopenReason(e.target.value);
                      setReopenError(null);
                    }}
                    rows={3}
                    placeholder={t('adminDashboard.reopenReasonPlaceholder')}
                    className="w-full text-xs px-3 py-2 bg-[var(--sheet)] border border-[var(--rule)] rounded-[4px] text-[var(--ink)] focus:outline-none focus:border-[var(--survey-green)]"
                    required
                  />
                </div>
              </div>

              <div className="shrink-0 px-5 py-3 border-t border-[var(--rule)] bg-[var(--sheet)] flex justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setReopenCase(null)}
                  disabled={submittingReopen}
                >
                  {t('common.cancel')}
                </Button>
                <Button
                  type="submit"
                  variant="primary"
                  size="sm"
                  icon={RotateCcw}
                  loading={submittingReopen}
                  disabled={submittingReopen}
                >
                  {submittingReopen ? t('adminDashboard.reopeningBtn') : t('adminDashboard.reopenConfirmBtn')}
                </Button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

      {/* Admin Resolution Verification Modal (Phase 3 Stage 3) via Portal */}
      {inspectingVerifyCase && createPortal(
        <div
          className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center bg-[#101820]/65 backdrop-blur-xs p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => !submittingVerify && setInspectingVerifyCase(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-[var(--sheet)] border border-[var(--rule)] rounded-t-[8px] sm:rounded-[6px] w-full sm:w-[min(1024px,calc(100vw-32px))] max-h-[95dvh] sm:max-h-[calc(100dvh-32px)] flex flex-col overflow-hidden shadow-2xl"
          >
            {/* Sticky Header */}
            <div className="shrink-0 px-5 sm:px-6 py-3.5 border-b border-[var(--rule)] bg-[var(--paper)]/70 flex items-start justify-between gap-2">
              <div>
                <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-[#8B5A06]">
                  Quality Gate & Resolution Verification
                </span>
                <div className="flex flex-wrap items-center gap-2 mt-0.5">
                  <h3 className="text-lg font-serif font-bold text-[var(--ink)]">
                    Verify Complaint {inspectingVerifyCase.reference_no}
                  </h3>
                  <StatusBadge status="Resolved - Pending Verification" />
                </div>
                <div className="text-xs text-[var(--ink-2)] mt-1">
                  <strong>{inspectingVerifyCase.problem}</strong> — {inspectingVerifyCase.problem_detail}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setInspectingVerifyCase(null)}
                className="min-w-[36px] min-h-[36px] flex items-center justify-center text-[var(--ink-2)] hover:text-[var(--ink)] p-1 rounded-[2px] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto p-5 sm:p-6 space-y-4">
            {verifyError && (
              <Notice variant="danger" title="Verification Notice">
                {verifyError}
              </Notice>
            )}

            {loadingVerifyDetail ? (
              <div className="py-12 text-center text-xs text-[#68716A]">
                Loading case details, GPS telemetry, and evidence photos...
              </div>
            ) : (
              <div className="space-y-4 text-xs">
                {/* 1. Assigned Enforcement Unit Summary */}
                <div className="flex flex-wrap items-center justify-between gap-2 p-3 bg-[#ECEAE2]/40 rounded-lg border border-[#DCDDD4]">
                  <div>
                    <span className="text-[10px] uppercase font-semibold text-[#68716A] block">Assigned Enforcement Unit</span>
                    <span className="text-xs font-medium text-[#252C29]">
                      {inspectingVerifyCase.assigned_staff_name || 'Staff Officer'} ({inspectingVerifyCase.assigned_department || 'Operations'})
                    </span>
                  </div>
                  <div className="text-right">
                    <span className="text-[10px] uppercase font-semibold text-[#68716A] block">Submitted / Priority</span>
                    <span className="text-xs text-[#252C29]">
                      {inspectingVerifyCase.created_at} • <strong>{inspectingVerifyCase.priority}</strong>
                    </span>
                  </div>
                </div>

                {/* 1b. Two-Party Geolocation Verification: Citizen vs Field Worker */}
                {(() => {
                  const comp = verifyCaseDetail?.complaint || inspectingVerifyCase;
                  const locCmp = verifyCaseDetail?.location_comparison;
                  const citizenLoc = locCmp?.citizen || {
                    latitude: comp.latitude,
                    longitude: comp.longitude,
                    accuracy_meters: comp.gps_accuracy,
                    location_source: comp.location_source || 'UNVERIFIED',
                    captured_at: comp.location_captured_at,
                    incident_address: comp.incident_address,
                    formatted_address: comp.formatted_address || comp.incident_address
                  };
                  const workerLoc = locCmp?.worker || {
                    latitude: comp.resolution_latitude,
                    longitude: comp.resolution_longitude,
                    accuracy_meters: comp.resolution_gps_accuracy,
                    location_source: comp.resolution_location_source || (comp.resolution_latitude != null ? 'DEVICE_GPS' : 'UNAVAILABLE'),
                    captured_at: comp.resolution_location_captured_at || comp.resolved_at,
                    detected_address: comp.resolution_address
                  };
                  const cmpStatus = locCmp?.status || (citizenLoc.latitude != null && workerLoc.latitude != null ? 'WITHIN_THRESHOLD' : 'LOCATION_UNAVAILABLE');
                  const thresholdM = locCmp?.threshold_meters ?? 50;
                  const distM = locCmp?.distance_meters;

                  const badgeStyle =
                    cmpStatus === 'WITHIN_THRESHOLD'
                      ? 'bg-[#367454]/15 text-[#367454] border-[#367454]/30'
                      : cmpStatus === 'OUTSIDE_THRESHOLD'
                      ? 'bg-[#B4483E]/15 text-[#B4483E] border-[#B4483E]/30'
                      : cmpStatus === 'INSUFFICIENT_ACCURACY'
                      ? 'bg-amber-100 text-amber-900 border-amber-300'
                      : 'bg-[#ECEAE2] text-[#68716A] border-[#DCDDD4]';

                  const statusLabel =
                    cmpStatus === 'WITHIN_THRESHOLD'
                      ? 'Within configured threshold'
                      : cmpStatus === 'OUTSIDE_THRESHOLD'
                      ? 'Outside configured threshold'
                      : cmpStatus === 'INSUFFICIENT_ACCURACY'
                      ? 'GPS accuracy insufficient'
                      : 'Location data unavailable';

                  return (
                    <div className="space-y-3">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        {/* A. CITIZEN REPORTED LOCATION */}
                        <div className="p-3.5 bg-white border border-[#DCDDD4] rounded-lg space-y-1.5">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-[#1D70B8] block">
                            A. Citizen Reported Location
                          </span>
                          <div className="text-xs font-medium text-[#252C29]">
                            {citizenLoc.incident_address || comp.incident_address}, {comp.borough} {comp.incident_zip}
                          </div>
                          <div className="text-[11px] text-[#68716A]">
                            <strong>{t('adminDashboard.locationTypeLabel')}:</strong>{' '}
                            <span className="text-[#254A40] font-medium">{comp.location_type || '—'}</span>
                          </div>
                          {citizenLoc.formatted_address && citizenLoc.formatted_address !== citizenLoc.incident_address && (
                            <div className="text-[11px] text-[#68716A]">
                              <strong>Geocoded:</strong> {citizenLoc.formatted_address}
                            </div>
                          )}
                          <div className="pt-1 border-t border-[#ECEAE2] space-y-0.5 text-[11px] text-[#68716A]">
                            <div>
                              <strong>Lat / Lon:</strong>{' '}
                              <span className="font-mono text-[#252C29]">
                                {citizenLoc.latitude != null && citizenLoc.longitude != null
                                  ? `${Number(citizenLoc.latitude).toFixed(5)}, ${Number(citizenLoc.longitude).toFixed(5)}`
                                  : 'Unavailable'}
                              </span>
                            </div>
                            <div>
                              <strong>Accuracy:</strong>{' '}
                              {citizenLoc.accuracy_meters != null ? `±${citizenLoc.accuracy_meters} m` : 'N/A'}
                            </div>
                            <div>
                              <strong>Captured:</strong> {citizenLoc.captured_at || comp.created_at || 'N/A'}
                            </div>
                            <div>
                              <strong>Source:</strong> {citizenLoc.location_source || 'UNVERIFIED'}
                            </div>
                          </div>
                        </div>

                        {/* B. FIELD WORKER COMPLETION LOCATION */}
                        <div className="p-3.5 bg-white border border-[#DCDDD4] rounded-lg space-y-1.5">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-[#8F6A2A] block">
                            B. Field Worker Completion Location
                          </span>
                          <div className="text-xs font-medium text-[#252C29]">
                            {workerLoc.detected_address || (workerLoc.latitude != null ? 'Address unavailable (GPS coordinates saved)' : 'Location data unavailable')}
                          </div>
                          <div className="pt-1 border-t border-[#ECEAE2] space-y-0.5 text-[11px] text-[#68716A]">
                            <div>
                              <strong>Lat / Lon:</strong>{' '}
                              <span className="font-mono text-[#252C29]">
                                {workerLoc.latitude != null && workerLoc.longitude != null
                                  ? `${Number(workerLoc.latitude).toFixed(5)}, ${Number(workerLoc.longitude).toFixed(5)}`
                                  : 'Unavailable'}
                              </span>
                            </div>
                            <div>
                              <strong>Accuracy:</strong>{' '}
                              {workerLoc.accuracy_meters != null ? `±${workerLoc.accuracy_meters} m` : 'N/A'}
                            </div>
                            <div>
                              <strong>Captured:</strong> {workerLoc.captured_at || comp.resolved_at || 'N/A'}
                            </div>
                            <div>
                              <strong>Source:</strong> {workerLoc.location_source || 'UNAVAILABLE'}
                            </div>
                          </div>
                        </div>
                      </div>

                      {/* C. LOCATION COMPARISON */}
                      <div className="p-3.5 bg-[#ECEAE2]/30 border border-[#DCDDD4] rounded-lg space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-[#252C29]">
                            Location Comparison (Haversine Consistency Check)
                          </span>
                          <span className={`px-2 py-0.5 rounded text-[11px] font-semibold border ${badgeStyle}`}>
                            {statusLabel}
                          </span>
                        </div>

                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                          <div className="bg-white p-2 rounded border border-[#DCDDD4]">
                            <span className="text-[#68716A] block text-[10px]">Distance</span>
                            <span className="font-mono font-bold text-[#252C29]">
                              {distM != null ? `~${distM} m` : 'N/A'}
                            </span>
                          </div>
                          <div className="bg-white p-2 rounded border border-[#DCDDD4]">
                            <span className="text-[#68716A] block text-[10px]">Configured Threshold</span>
                            <span className="font-mono font-semibold text-[#252C29]">{thresholdM} m</span>
                          </div>
                          <div className="bg-white p-2 rounded border border-[#DCDDD4]">
                            <span className="text-[#68716A] block text-[10px]">Citizen Accuracy</span>
                            <span className="font-mono text-[#252C29]">
                              {citizenLoc.accuracy_meters != null ? `±${citizenLoc.accuracy_meters} m` : 'N/A'}
                            </span>
                          </div>
                          <div className="bg-white p-2 rounded border border-[#DCDDD4]">
                            <span className="text-[#68716A] block text-[10px]">Worker Accuracy</span>
                            <span className="font-mono text-[#252C29]">
                              {workerLoc.accuracy_meters != null ? `±${workerLoc.accuracy_meters} m` : 'N/A'}
                            </span>
                          </div>
                        </div>

                        {(cmpStatus === 'OUTSIDE_THRESHOLD' || cmpStatus === 'INSUFFICIENT_ACCURACY') && (
                          <div className="p-2.5 bg-amber-50 border border-amber-200 rounded text-[11px] text-amber-900 flex items-start gap-2">
                            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                            <div>
                              <strong>Location Consistency Advisory:</strong>{' '}
                              {locCmp?.summary || statusLabel} Please inspect both locations and evidence photos before making the final administrative decision.
                            </div>
                          </div>
                        )}

                        <LocationComparisonMap
                          citizen={citizenLoc}
                          worker={workerLoc}
                          distanceMeters={distM}
                          thresholdMeters={thresholdM}
                          status={cmpStatus}
                        />
                      </div>
                    </div>
                  );
                })()}

                {/* 2. Field Staff Completion Report */}
                <div className="p-3.5 bg-white border border-[#DCDDD4] rounded-lg space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-[#252C29] flex items-center gap-1.5">
                      <FileText className="w-4 h-4 text-[#254A40]" />
                      Field Work Completion Report
                    </span>
                    {inspectingVerifyCase.updated_at && (
                      <span className="text-[11px] text-[#68716A]">
                        Completed: {inspectingVerifyCase.updated_at}
                      </span>
                    )}
                  </div>
                  <div className="p-2.5 bg-[#ECEAE2]/20 rounded border border-[#ECEAE2] text-[#252C29]">
                    <strong className="block text-[11px] text-[#68716A] mb-1">Officer Work Notes:</strong>
                    <p className="whitespace-pre-wrap">{inspectingVerifyCase.resolution_notes || 'No work notes provided.'}</p>
                  </div>

                  {/* Technical details if present */}
                  {inspectingVerifyCase.completion_details && (
                    <div className="text-[11px] text-[#68716A] pt-1">
                      <strong>Technical Completion Details: </strong>
                      <span>{inspectingVerifyCase.completion_details}</span>
                    </div>
                  )}

                  {/* Field GPS Provenance */}
                  {inspectingVerifyCase.resolution_latitude && (
                    <div className="flex items-center gap-1.5 text-[11px] text-[#68716A] pt-1 border-t border-[#ECEAE2]">
                      <MapPin className="w-3.5 h-3.5 text-[#8F6A2A]" />
                      <span>
                        Field GPS Provenance: {inspectingVerifyCase.resolution_latitude.toFixed(4)}, {inspectingVerifyCase.resolution_longitude.toFixed(4)}
                        {inspectingVerifyCase.resolution_gps_accuracy ? ` (±${inspectingVerifyCase.resolution_gps_accuracy}m accuracy, ${inspectingVerifyCase.location_source || 'DEVICE_GPS'})` : ''}
                      </span>
                    </div>
                  )}
                </div>

                {/* 3. BEFORE & AFTER EVIDENCE COMPARISON (Two-Column Side-by-Side) */}
                {(() => {
                  const allEvidence = verifyCaseDetail?.evidence || [];
                  const beforeEvidence = verifyCaseDetail?.before_evidence || allEvidence.filter((e) => e.evidence_stage === 'CITIZEN_BEFORE');
                  const afterEvidence = verifyCaseDetail?.after_evidence || allEvidence.filter((e) => e.evidence_stage !== 'CITIZEN_BEFORE');
                  const rejectionHistory = (verifyCaseDetail?.history || []).filter(
                    (h) => h.action === 'Resolution Rejected' || h.action === 'Work Completed — Queued for Verification'
                  );

                  return (
                    <div className="p-4 bg-[#101820] text-[#F5F2EB] border border-[#263340] rounded-[2px] space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#263340] pb-2.5">
                        <span className="font-mono font-semibold text-[#F5F2EB] flex items-center gap-2 text-xs tracking-wider uppercase">
                          <Camera className="w-4 h-4 text-[#2E7D4F]" />
                          {t('adminDashboard.beforeAfterTitle')}
                        </span>
                        <span className="font-mono text-[10px] text-[#9AA5B1]">
                          {t('adminDashboard.beforeAfterHint')}
                        </span>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        {/* LEFT: CITIZEN REPORTED PROBLEM — BEFORE */}
                        <div className="p-3 rounded-[2px] border border-[#B97A0B]/40 bg-[#16202A] space-y-2.5">
                          <div className="flex items-center justify-between gap-2 border-b border-[#263340] pb-2">
                            <div>
                              <span className="font-mono text-[11px] font-bold uppercase tracking-wider text-[#E09F3E] block">
                                {t('adminDashboard.citizenBeforeHeader')}
                              </span>
                              <span className="font-mono text-[10px] text-[#9AA5B1]">
                                {beforeEvidence.length > 0
                                  ? `${t('common.timestamp')}: ${beforeEvidence[0].uploaded_at || beforeEvidence[0].created_at || 'N/A'}`
                                  : t('adminDashboard.citizenBeforeEmpty')}
                              </span>
                            </div>
                            <span className="px-2 py-0.5 rounded-[2px] text-[10px] font-mono font-semibold bg-[#B97A0B]/20 text-[#E09F3E]">
                              {t('adminDashboard.photoCount', { count: beforeEvidence.length })}
                            </span>
                          </div>

                          {beforeEvidence.length < 2 && (
                            <div className="px-2.5 py-1.5 rounded-[2px] bg-[#101820] border border-[#263340] text-[11px] text-[#9AA5B1]">
                              {t('adminDashboard.legacyBeforeNote')}
                            </div>
                          )}

                          {beforeEvidence.length > 0 ? (
                            <div className="grid grid-cols-2 gap-2.5">
                              {beforeEvidence.map((ev) => (
                                <EvidencePlate
                                  key={ev.id}
                                  dark
                                  evidence={ev}
                                  stageLabel="BEFORE"
                                  onClick={() => setLightboxImage({ ...ev, _stageLabel: 'CITIZEN BEFORE' })}
                                />
                              ))}
                            </div>
                          ) : (
                            <div className="py-6 text-center text-[#9AA5B1] text-xs italic bg-[#101820] rounded-[2px] border border-dashed border-[#263340]">
                              {t('adminDashboard.citizenBeforeEmpty')}
                            </div>
                          )}
                        </div>

                        {/* RIGHT: FIELD WORK COMPLETED — AFTER */}
                        <div className="p-3 rounded-[2px] border border-[#2E7D4F]/50 bg-[#16202A] space-y-2.5">
                          <div className="flex items-center justify-between gap-2 border-b border-[#263340] pb-2">
                            <div>
                              <span className="font-mono text-[11px] font-bold uppercase tracking-wider text-[#A3D9B1] block">
                                {t('adminDashboard.workerAfterHeader')}
                              </span>
                              <span className="font-mono text-[10px] text-[#9AA5B1]">
                                {inspectingVerifyCase.assigned_staff_name || afterEvidence[0]?.uploader_name || 'Assigned Staff'}
                                {afterEvidence.length > 0 ? ` • ${afterEvidence[0].uploaded_at || afterEvidence[0].created_at || ''}` : ''}
                              </span>
                            </div>
                            <span className="px-2 py-0.5 rounded-[2px] text-[10px] font-mono font-semibold bg-[#0F5C4D]/50 text-[#A3D9B1]">
                              {t('adminDashboard.photoCount', { count: afterEvidence.length })}
                            </span>
                          </div>

                          {afterEvidence.length > 0 && afterEvidence.length < 2 && (
                            <div className="px-2.5 py-1.5 rounded-[2px] bg-[#101820] border border-[#263340] text-[11px] text-[#9AA5B1]">
                              {t('adminDashboard.legacyAfterNote')}
                            </div>
                          )}

                          {afterEvidence.length > 0 ? (
                            <div className="grid grid-cols-2 gap-2.5">
                              {afterEvidence.map((ev) => (
                                <EvidencePlate
                                  key={ev.id}
                                  dark
                                  evidence={ev}
                                  stageLabel="AFTER"
                                  onClick={() => setLightboxImage({ ...ev, _stageLabel: 'WORKER AFTER' })}
                                />
                              ))}
                            </div>
                          ) : (
                            <div className="py-6 text-center text-[#E06D53] text-xs italic bg-[#101820] rounded-[2px] border border-dashed border-[#B5452B]/50">
                              {t('adminDashboard.workerAfterEmpty')}
                            </div>
                          )}
                        </div>
                      </div>

                      {rejectionHistory.length > 0 && (
                        <div className="pt-2 border-t border-[#263340] space-y-1.5">
                          <span className="text-[11px] font-mono font-semibold text-[#F5F2EB] block">
                            Verification &amp; Rework History ({rejectionHistory.length})
                          </span>
                          <div className="max-h-28 overflow-y-auto space-y-1">
                            {rejectionHistory.map((h) => (
                              <div key={h.id} className="text-[11px] p-2 bg-[#16202A] rounded-[2px] border border-[#263340] flex justify-between gap-2">
                                <span>
                                  <strong className={h.action === 'Resolution Rejected' ? 'text-[#E06D53]' : 'text-[#A3D9B1]'}>{h.action}:</strong>{' '}
                                  {h.comment}
                                </span>
                                <span className="text-[#9AA5B1] font-mono shrink-0">{h.created_at}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })()}

                {/* 4. Admin Quality Verification Decision Form */}
                <form onSubmit={handleVerifySubmit} className="p-4 bg-[#ECEAE2]/30 rounded-lg border border-[#DCDDD4] space-y-3.5">
                  <div className="font-semibold text-[#252C29] text-xs">
                    Administrative Quality Decision <span className="text-[#B4483E]">*</span>
                  </div>

                  {/* Radio Choice */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <label
                      className={`p-3 rounded-lg border cursor-pointer transition-all flex items-start gap-2.5 ${
                        verifyAction === 'APPROVE'
                          ? 'border-[#367454] bg-[#367454]/10 text-[#367454]'
                          : 'border-[#DCDDD4] bg-white text-[#252C29] hover:bg-[#ECEAE2]/40'
                      }`}
                    >
                      <input
                        type="radio"
                        name="verifyAction"
                        value="APPROVE"
                        checked={verifyAction === 'APPROVE'}
                        onChange={() => {
                          setVerifyAction('APPROVE');
                          setVerifyConfirmRequired(false);
                          setVerifyError(null);
                        }}
                        className="mt-0.5 accent-[#367454]"
                      />
                      <div>
                        <span className="font-semibold block text-xs">{t('adminDashboard.approveTitle')}</span>
                        <span className="text-[11px] text-[#68716A] block mt-0.5">
                          {t('adminDashboard.approveDesc')}
                        </span>
                      </div>
                    </label>

                    <label
                      className={`p-3 rounded-lg border cursor-pointer transition-all flex items-start gap-2.5 ${
                        verifyAction === 'REJECT'
                          ? 'border-[#B4483E] bg-[#B4483E]/10 text-[#B4483E]'
                          : 'border-[#DCDDD4] bg-white text-[#252C29] hover:bg-[#ECEAE2]/40'
                      }`}
                    >
                      <input
                        type="radio"
                        name="verifyAction"
                        value="REJECT"
                        checked={verifyAction === 'REJECT'}
                        onChange={() => {
                          setVerifyAction('REJECT');
                          setVerifyConfirmRequired(false);
                          setVerifyError(null);
                        }}
                        className="mt-0.5 accent-[#B4483E]"
                      />
                      <div>
                        <span className="font-semibold block text-xs">{t('adminDashboard.rejectTitle')}</span>
                        <span className="text-[11px] text-[#68716A] block mt-0.5">
                          {t('adminDashboard.rejectDesc')}
                        </span>
                      </div>
                    </label>
                  </div>

                  {/* Conditional Inputs */}
                  {verifyAction === 'APPROVE' ? (
                    <div>
                      <label className="block text-xs font-semibold text-[#252C29] mb-1">
                        {t('adminDashboard.adminNotesLabel')}
                      </label>
                      <input
                        type="text"
                        value={verifyNotes}
                        onChange={(e) => setVerifyNotes(e.target.value)}
                        placeholder="e.g. Field inspection verified compliant with municipal standards."
                        className="w-full text-xs px-3 py-2 bg-white border border-[#DCDDD4] rounded-md text-[#252C29] focus:outline-none focus:border-[#254A40]"
                      />
                    </div>
                  ) : (
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="block text-xs font-semibold text-[#B4483E]">
                          {t('adminDashboard.rejectionReasonLabel')} <span className="text-[#B4483E]">*</span>
                        </label>
                        <span className={`text-[10px] ${verifyRejectionReason.trim().length >= 5 ? 'text-[#367454]' : 'text-[#68716A]'}`}>
                          {verifyRejectionReason.trim().length}/5 chars minimum
                        </span>
                      </div>
                      <VoiceInput
                        name="verifyRejectionReason"
                        value={verifyRejectionReason}
                        onChange={(e) => {
                          setVerifyRejectionReason(e.target.value);
                          if (verifyError) setVerifyError(null);
                        }}
                        rows={3}
                        placeholder={t('adminDashboard.rejectionReasonPlaceholder')}
                        required
                        minLength={5}
                        ariaLabel={t('adminDashboard.rejectionReasonLabel')}
                      />
                      {verifyRejectionReason.trim().length > 0 && (
                        <div className="mt-2 p-2.5 bg-[var(--brick)]/8 border-l-2 border-l-[var(--brick)] border border-[var(--brick)]/30 rounded-[2px] text-[11px] space-y-0.5">
                          <span className="font-mono font-semibold text-[var(--brick)] block">
                            {t('citizenUpgrade.whatWorkerWillSee')}:
                          </span>
                          <p className="text-[var(--ink)]">{verifyRejectionReason.trim()}</p>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Irreversible Action Confirmation Box */}
                  {verifyConfirmRequired && (
                    <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-900 space-y-1">
                      <div className="font-semibold flex items-center gap-1.5">
                        <AlertTriangle className="w-4 h-4 text-amber-700" />
                        Please Confirm Action
                      </div>
                      <p>
                        Are you sure you want to officially{' '}
                        <strong>{verifyAction === 'APPROVE' ? 'APPROVE & CLOSE' : 'REJECT FOR REWORK'}</strong>{' '}
                        complaint {inspectingVerifyCase.reference_no}?
                        {verifyAction === 'APPROVE'
                          ? ' The ticket will be permanently closed and the citizen notified.'
                          : ' The ticket will revert to In Progress and the officer instructed to perform rework.'}
                      </p>
                    </div>
                  )}

                  {/* Sticky Submit / Cancel Buttons */}
                  <div className="sticky bottom-0 -mx-4 px-4 py-3 bg-[var(--sheet)] border-t border-[var(--rule)] flex items-center justify-end gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setInspectingVerifyCase(null)}
                      disabled={submittingVerify}
                    >
                      Cancel
                    </Button>

                    {!verifyConfirmRequired ? (
                      <Button
                        type="submit"
                        variant={verifyAction === 'APPROVE' ? 'primary' : 'danger'}
                        size="sm"
                        disabled={submittingVerify}
                      >
                        {verifyAction === 'APPROVE' ? (
                          <>
                            <Check className="w-3.5 h-3.5 mr-1" /> Approve & Close...
                          </>
                        ) : (
                          <>
                            <RotateCcw className="w-3.5 h-3.5 mr-1" /> Request Rework...
                          </>
                        )}
                      </Button>
                    ) : (
                      <>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => setVerifyConfirmRequired(false)}
                          disabled={submittingVerify}
                        >
                          Back
                        </Button>
                        <Button
                          type="submit"
                          variant={verifyAction === 'APPROVE' ? 'primary' : 'danger'}
                          size="sm"
                          disabled={submittingVerify}
                        >
                          {submittingVerify
                            ? 'Applying...'
                            : verifyAction === 'APPROVE'
                            ? 'Yes, Confirm & Close'
                            : 'Yes, Confirm & Reject'}
                        </Button>
                      </>
                    )}
                  </div>
                </form>
              </div>
            )}
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Enlarged Image Lightbox Modal with Native CSS Zoom */}
      {lightboxImage && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 backdrop-blur-xs p-3 sm:p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => {
            setLightboxImage(null);
            setLightboxZoom(1);
          }}
        >
          <div
            className="relative max-w-4xl w-full max-h-[92vh] bg-[#101820] text-[#F5F2EB] border border-[#263340] rounded-[4px] overflow-hidden shadow-2xl flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex flex-wrap items-center justify-between px-4 py-2.5 border-b border-[#263340] gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span className={`px-2 py-0.5 rounded-[2px] font-mono text-[10px] font-bold uppercase shrink-0 ${
                  lightboxImage.evidence_stage === 'CITIZEN_BEFORE' || lightboxImage._stageLabel === 'CITIZEN BEFORE'
                    ? 'bg-[#B97A0B]/20 text-[#E09F3E]'
                    : 'bg-[#0F5C4D] text-[#A3D9B1]'
                }`}>
                  {lightboxImage._stageLabel || (lightboxImage.evidence_stage === 'CITIZEN_BEFORE' ? 'CITIZEN BEFORE' : 'WORKER AFTER')}
                </span>
                <div className="font-mono text-xs text-[#F5F2EB] truncate max-w-[260px] sm:max-w-[380px]">
                  {lightboxImage.original_filename || 'Evidence Photo'}
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                {[1, 1.5, 2].map((z) => (
                  <button
                    key={z}
                    type="button"
                    onClick={() => setLightboxZoom(z)}
                    className={`px-2 py-1 rounded-[2px] font-mono text-[11px] border cursor-pointer ${
                      lightboxZoom === z
                        ? 'bg-[#0F5C4D] border-[#2E7D4F] text-white'
                        : 'bg-[#16202A] border-[#263340] text-[#9AA5B1] hover:text-white'
                    }`}
                  >
                    {z}x
                  </button>
                ))}
                <button
                  type="button"
                  aria-label="Close image viewer"
                  className="min-w-[36px] min-h-[36px] flex items-center justify-center text-[#9AA5B1] hover:text-white p-1 rounded-[2px] cursor-pointer ml-1"
                  onClick={() => {
                    setLightboxImage(null);
                    setLightboxZoom(1);
                  }}
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="flex-1 overflow-auto p-4 bg-black flex items-center justify-center">
              <AuthenticatedImage
                evidenceId={lightboxImage.id}
                alt={lightboxImage.original_filename || 'Enlarged Evidence'}
                style={{ transform: `scale(${lightboxZoom})`, transformOrigin: 'center center' }}
                className="max-h-[74vh] w-auto max-w-full object-contain transition-transform duration-150"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
