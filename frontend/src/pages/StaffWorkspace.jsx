import React, { useState, useEffect, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import {
  Clock,
  Play,
  Pause,
  CheckCircle2,
  RefreshCw,
  FileText,
  ChevronRight,
  Upload,
  Image as ImageIcon,
  MapPin,
  X,
  AlertTriangle,
  Eye,
  ShieldCheck,
  AlertCircle,
  ExternalLink,
  Camera
} from 'lucide-react';
import Card from '../components/ui/Card';
import StatCard from '../components/ui/StatCard';
import Button from '../components/ui/Button';
import Notice from '../components/ui/Notice';
import AuthenticatedImage from '../components/ui/AuthenticatedImage';
import CameraCaptureModal from '../components/ui/CameraCaptureModal';
import SectionHeader from '../components/ui/SectionHeader';
import StatusBadge from '../components/ui/StatusBadge';
import EvidencePlate from '../components/ui/EvidencePlate';
import { SkeletonList } from '../components/ui/Skeleton';
import EmptyState from '../components/ui/EmptyState';
import {
  fetchOperationalComplaints,
  fetchOperationalComplaintDetail,
  updateOperationalStatus,
  addOperationalNote,
  uploadCompletionEvidence,
  reverseGeocodeCoordinates,
  fetchGeolocationConfig
} from '../services/api';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../i18n';
import VoiceInput from '../components/ui/VoiceInput';

export default function StaffWorkspace({ onNavigate }) {
  const { user } = useAuth();
  const { t, tStatus } = useLanguage();
  const [complaints, setComplaints] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [actionSuccess, setActionSuccess] = useState(null);

  // Active modal state
  const [modalType, setModalType] = useState(null); // 'hold' | 'resolve' | 'note'
  const [selectedCase, setSelectedCase] = useState(null);
  const [submittingAction, setSubmittingAction] = useState(false);
  const [activeQueueTab, setActiveQueueTab] = useState('my_tasks'); // 'my_tasks' | 'unclaimed' | 'all'

  // Hold modal form state
  const [holdReason, setHoldReason] = useState('');
  const [holdUntil, setHoldUntil] = useState('');

  // Note modal form state
  const [noteComment, setNoteComment] = useState('');
  const [isPublicNote, setIsPublicNote] = useState(true);

  // Completion Evidence Modal state (Phase 3 Stage 2)
  const [resolutionNotes, setResolutionNotes] = useState('');
  const [completionDetails, setCompletionDetails] = useState('');
  const [evidencePhotos, setEvidencePhotos] = useState([]); // array of { file, name, size, previewUrl }
  const [resolutionGps, setResolutionGps] = useState(null); // { latitude, longitude, accuracy, captured_at, location_source, address, resolvingAddress }
  const [detectingGps, setDetectingGps] = useState(false);
  const [gpsError, setGpsError] = useState(null);
  const [geoConfig, setGeoConfig] = useState({ poor_accuracy_threshold_meters: 50 });
  const [photoError, setPhotoError] = useState(null);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [showWorkerCamera, setShowWorkerCamera] = useState(false);
  const [rejectionNotice, setRejectionNotice] = useState(null); // if case was previously rejected by admin
  const [priorEvidence, setPriorEvidence] = useState([]);
  const fileInputRef = useRef(null);

  // Case Inspection Detail Modal State
  const [inspectingCase, setInspectingCase] = useState(null);
  const [caseDetail, setCaseDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);

  // Zoomed Image Modal State
  const [zoomedImage, setZoomedImage] = useState(null);
  const actionModalBodyRef = useRef(null);
  const detailBodyRef = useRef(null);

  const hasOpenModal = Boolean((modalType && selectedCase) || inspectingCase || zoomedImage);

  // Lock background page scroll and handle Escape key while modal is open
  useEffect(() => {
    if (!hasOpenModal) return undefined;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (e) => {
      if (e.key !== 'Escape') return;
      if (zoomedImage) {
        setZoomedImage(null);
      } else if (showWorkerCamera) {
        setShowWorkerCamera(false);
      } else if (modalType) {
        setModalType(null);
      } else if (inspectingCase) {
        setInspectingCase(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [hasOpenModal, zoomedImage, showWorkerCamera, modalType, inspectingCase]);

  // Reset modal scroll position whenever opened
  useEffect(() => {
    if (modalType && selectedCase && actionModalBodyRef.current) {
      actionModalBodyRef.current.scrollTop = 0;
    }
  }, [modalType, selectedCase]);

  useEffect(() => {
    if (inspectingCase && detailBodyRef.current) {
      detailBodyRef.current.scrollTop = 0;
    }
  }, [inspectingCase]);

  const loadAssignedQueue = useCallback(async () => {
    setLoading(true);
    setError(null);
    const res = await fetchOperationalComplaints();
    if (res.success && res.data) {
      setComplaints(res.data.complaints || []);
    } else {
      setError(res.error || 'Failed to load assigned queue.');
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    loadAssignedQueue();
  }, [loadAssignedQueue, user?.id, user?.department]);

  // Clean up object URLs on component unmount
  useEffect(() => {
    return () => {
      evidencePhotos.forEach((item) => {
        if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
      });
    };
  }, [evidencePhotos]);

  // Handle direct transition to In Progress
  const handleStartWork = async (item) => {
    setLoading(true);
    setActionSuccess(null);
    setError(null);
    const res = await updateOperationalStatus(item.reference_no, {
      to_status: 'In Progress',
      comment: `${user?.full_name || 'Officer'} initiated field investigation and active work.`
    });
    if (res.success) {
      setActionSuccess(`Complaint ${item.reference_no} is now marked 'In Progress'.`);
      loadAssignedQueue();
      if (inspectingCase && inspectingCase.reference_no === item.reference_no) {
        handleOpenCaseDetail(item);
      }
    } else {
      setError(res.error || 'Failed to update status.');
      setLoading(false);
    }
  };

  // Handle Resume Work from Hold
  const handleResumeWork = async (item) => {
    setLoading(true);
    setActionSuccess(null);
    setError(null);
    const res = await updateOperationalStatus(item.reference_no, {
      to_status: 'In Progress',
      comment: 'Operational blocker cleared. Active work resumed.'
    });
    if (res.success) {
      setActionSuccess(`Complaint ${item.reference_no} resumed to 'In Progress'.`);
      loadAssignedQueue();
      if (inspectingCase && inspectingCase.reference_no === item.reference_no) {
        handleOpenCaseDetail(item);
      }
    } else {
      setError(res.error || 'Failed to resume work.');
      setLoading(false);
    }
  };

  // Open Completion Modal and load any prior admin rejection / evidence context
  const handleOpenResolveModal = async (item) => {
    setSelectedCase(item);
    setResolutionNotes('');
    setCompletionDetails('');
    setResolutionGps(null);
    setGpsError(null);
    setPhotoError(null);
    setRejectionNotice(null);
    setPriorEvidence([]);

    // Clear any previous previews
    evidencePhotos.forEach((p) => {
      if (p.previewUrl) URL.revokeObjectURL(p.previewUrl);
    });
    setEvidencePhotos([]);

    // Fetch geolocation thresholds & automatically trigger GPS + address capture
    fetchGeolocationConfig().then((cfgRes) => {
      if (cfgRes.success && cfgRes.data) {
        setGeoConfig(cfgRes.data);
      }
    });
    handleDetectResolutionLocation();

    // Fetch complaint history to inspect if this complaint had a prior admin rejection
    try {
      const res = await fetchOperationalComplaintDetail(item.reference_no);
      if (res.success && res.data) {
        const hist = res.data.history || [];
        const lastRejection = [...hist].reverse().find((h) => h.action === 'Resolution Rejected');
        if (lastRejection) {
          setRejectionNotice({
            reason: lastRejection.comment || 'Admin requested rework.',
            date: lastRejection.created_at,
            actor: lastRejection.actor_name
          });
        }
        if (res.data.evidence && res.data.evidence.length > 0) {
          setPriorEvidence(res.data.evidence);
        }
      }
    } catch {
      // Non-blocking metadata enrichment
    }

    setModalType('resolve');
  };

  // Handle Photo File Selection with Validation
  const handlePhotoSelect = (e) => {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    setPhotoError(null);

    const allowedTypes = ['image/jpeg', 'image/png', 'image/webp'];
    const maxBytes = 5 * 1024 * 1024; // 5 MB

    const currentCount = evidencePhotos.length;
    if (currentCount + files.length > 5) {
      setPhotoError(`Maximum 5 evidence photos allowed. (Currently selected: ${currentCount}, tried to add: ${files.length})`);
      return;
    }

    const validItems = [];
    for (const f of files) {
      if (!allowedTypes.includes(f.type.toLowerCase())) {
        setPhotoError(`File '${f.name}' has an unsupported format. Only JPEG, PNG, and WEBP images are permitted.`);
        return;
      }
      if (f.size > maxBytes) {
        setPhotoError(`File '${f.name}' (${(f.size / (1024 * 1024)).toFixed(2)} MB) exceeds the 5 MB limit.`);
        return;
      }
      validItems.push({
        file: f,
        name: f.name,
        size: (f.size / 1024).toFixed(0) + ' KB',
        previewUrl: URL.createObjectURL(f)
      });
    }

    setEvidencePhotos((prev) => [...prev, ...validItems]);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleRemovePhoto = (index) => {
    setEvidencePhotos((prev) => {
      const item = prev[index];
      if (item?.previewUrl) {
        URL.revokeObjectURL(item.previewUrl);
      }
      return prev.filter((_, i) => i !== index);
    });
  };

  // Handle automatic GPS + reverse-geocoded address detection
  const handleDetectResolutionLocation = () => {
    if (typeof window === 'undefined' || !navigator.geolocation) {
      setGpsError('Geolocation is not supported by your browser. Completion can still be submitted, but location will be marked unavailable.');
      return;
    }
    setDetectingGps(true);
    setGpsError(null);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(6));
        const lon = Number(pos.coords.longitude.toFixed(6));
        const acc = pos.coords.accuracy !== null && pos.coords.accuracy !== undefined
          ? Math.round(pos.coords.accuracy * 10) / 10
          : null;
        const capturedAt = new Date(pos.timestamp || Date.now()).toISOString();

        setResolutionGps({
          latitude: lat,
          longitude: lon,
          accuracy: acc,
          captured_at: capturedAt,
          location_source: 'DEVICE_GPS',
          address: null,
          resolvingAddress: true
        });
        setDetectingGps(false);

        try {
          const geoRes = await reverseGeocodeCoordinates(lat, lon);
          const detectedAddr = geoRes?.success && geoRes?.data
            ? (geoRes.data.address || geoRes.data.incident_address || null)
            : null;
          setResolutionGps((prev) => (
            prev && prev.latitude === lat && prev.longitude === lon
              ? { ...prev, address: detectedAddr, resolvingAddress: false }
              : prev
          ));
        } catch {
          setResolutionGps((prev) => (
            prev && prev.latitude === lat && prev.longitude === lon
              ? { ...prev, resolvingAddress: false }
              : prev
          ));
        }
      },
      (err) => {
        setDetectingGps(false);
        const reason = err.code === 1
          ? 'Location permission was denied.'
          : err.code === 2
          ? 'GPS position unavailable.'
          : err.code === 3
          ? 'Location request timed out.'
          : err.message;
        setGpsError(`Unable to capture GPS location (${reason}). You may retry GPS capture or submit without GPS (logged as unavailable).`);
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
    );
  };

  // Submit Modal Actions (Hold, Resolve with Evidence, Note)
  const handleModalSubmit = async (e) => {
    e.preventDefault();
    if (!selectedCase) return;
    setSubmittingAction(true);
    setError(null);

    try {
      if (modalType === 'hold') {
        if (!holdReason.trim()) {
          alert('Hold reason is required.');
          setSubmittingAction(false);
          return;
        }
        const res = await updateOperationalStatus(selectedCase.reference_no, {
          to_status: 'On Hold',
          hold_reason: holdReason.trim(),
          hold_until: holdUntil || null,
          comment: `Placed on hold: ${holdReason.trim()}`
        });
        if (res.success) {
          setActionSuccess(`Complaint ${selectedCase.reference_no} placed on hold.`);
          setModalType(null);
          loadAssignedQueue();
        } else {
          setError(res.error || 'Failed to place on hold.');
        }
      } else if (modalType === 'resolve') {
        // Validation checks
        if (!resolutionNotes.trim() || resolutionNotes.trim().length < 5) {
          setPhotoError('Work completion notes are required (minimum 5 characters).');
          setSubmittingAction(false);
          return;
        }
        if (evidencePhotos.length < 2) {
          setPhotoError(t('staffWorkspace.minAfterPhotosError'));
          setSubmittingAction(false);
          return;
        }
        if (evidencePhotos.length > 5) {
          setPhotoError('Maximum 5 resolution photos are permitted.');
          setSubmittingAction(false);
          return;
        }

        // Build FormData
        const formData = new FormData();
        formData.append('notes', resolutionNotes.trim());
        if (completionDetails.trim()) {
          formData.append('completion_details', completionDetails.trim());
        }
        if (resolutionGps) {
          formData.append('latitude', String(resolutionGps.latitude));
          formData.append('longitude', String(resolutionGps.longitude));
          if (resolutionGps.accuracy !== null && resolutionGps.accuracy !== undefined) {
            formData.append('gps_accuracy', String(resolutionGps.accuracy));
          }
          formData.append('location_source', resolutionGps.location_source || 'DEVICE_GPS');
          if (resolutionGps.captured_at) {
            formData.append('location_captured_at', resolutionGps.captured_at);
          }
          if (resolutionGps.address) {
            formData.append('completion_address', resolutionGps.address);
          }
        }
        evidencePhotos.forEach((item) => {
          formData.append('photos', item.file, item.name);
        });
        formData.append(
          'photo_metadata',
          JSON.stringify(evidencePhotos.map((p) => p.metadata || { capture_source: 'GALLERY_UPLOAD', is_watermarked: false }))
        );

        setUploadProgress(0);
        const res = await uploadCompletionEvidence(selectedCase.reference_no, formData, (pct) => {
          setUploadProgress(pct);
        });
        if (res.success) {
          setUploadProgress(100);
          setActionSuccess(
            `Complaint ${selectedCase.reference_no} marked 'Resolved – Pending Verification'. Queued for administrative review and final closure.`
          );
          // Revoke previews
          evidencePhotos.forEach((p) => {
            if (p.previewUrl) URL.revokeObjectURL(p.previewUrl);
          });
          setEvidencePhotos([]);
          setModalType(null);
          loadAssignedQueue();
          if (inspectingCase && inspectingCase.reference_no === selectedCase.reference_no) {
            handleOpenCaseDetail(selectedCase);
          }
        } else {
          setPhotoError(res.error || 'Failed to submit completion evidence. Please review and retry.');
          setError(res.error || 'Failed to submit completion evidence.');
        }
      } else if (modalType === 'note') {
        if (!noteComment.trim()) {
          alert('Note comment cannot be empty.');
          setSubmittingAction(false);
          return;
        }
        const res = await addOperationalNote(selectedCase.reference_no, {
          comment: noteComment.trim(),
          is_public: isPublicNote
        });
        if (res.success) {
          setActionSuccess(`Progress note added to ${selectedCase.reference_no}.`);
          setModalType(null);
          loadAssignedQueue();
          if (inspectingCase && inspectingCase.reference_no === selectedCase.reference_no) {
            handleOpenCaseDetail(selectedCase);
          }
        } else {
          setError(res.error || 'Failed to record note.');
        }
      }
    } catch (err) {
      setError(err.message || 'An error occurred.');
    }
    setSubmittingAction(false);
  };

  // Open Full Case Details & Audit Timeline Drawer
  const handleOpenCaseDetail = async (item) => {
    setInspectingCase(item);
    setDetailLoading(true);
    const res = await fetchOperationalComplaintDetail(item.reference_no);
    if (res.success && res.data) {
      setCaseDetail(res.data);
    } else {
      setCaseDetail(null);
    }
    setDetailLoading(false);
  };

  // Workload tallies
  const myTasks = complaints.filter((c) => c.assigned_staff_id === user?.id);
  const unclaimedTasks = complaints.filter((c) => !c.assigned_staff_id && c.assigned_department === user?.department);
  const displayedTasks = activeQueueTab === 'my_tasks'
    ? myTasks
    : activeQueueTab === 'unclaimed'
    ? unclaimedTasks
    : complaints;

  const assignedCount = complaints.filter((c) => c.status === 'Assigned').length;
  const inProgressCount = complaints.filter((c) => c.status === 'In Progress').length;
  const onHoldCount = complaints.filter((c) => c.status === 'On Hold').length;
  const pendingVerifyCount = complaints.filter((c) => c.status === 'Resolved - Pending Verification').length;
  const closedCount = complaints.filter((c) => c.status === 'Closed').length;

  return (
    <div className="space-y-6">
      {/* Header */}
      <SectionHeader
        index="05"
        title={t('staffWorkspace.title')}
        subtitle={t('staffWorkspace.subtitle')}
        action={
          <Button size="sm" variant="outline" onClick={loadAssignedQueue}>
            <RefreshCw className="w-3.5 h-3.5 mr-1" />
            {t('common.refresh')}
          </Button>
        }
      />

      {actionSuccess && (
        <Notice variant="success" title="Status Updated">
          {actionSuccess}
        </Notice>
      )}

      {error && (
        <Notice variant="danger" title="Operational Notice">
          {error}
        </Notice>
      )}

      {/* Next Required Action Banner */}
      {(() => {
        const nextInProgress = myTasks.find((c) => c.status === 'In Progress');
        const nextAssigned = myTasks.find((c) => c.status === 'Assigned');
        const nextUnclaimed = unclaimedTasks[0];
        return (
          <div className="p-4 bg-[var(--sheet)] border-l-4 border-l-[var(--survey-green)] border border-[var(--rule)] rounded-[4px] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="space-y-0.5">
              <div className="font-mono text-[10px] uppercase tracking-wider text-[var(--survey-green)] font-semibold">
                {t('citizenUpgrade.nextActionTitle')}
              </div>
              <div className="text-sm font-serif text-[var(--ink)]">
                {nextInProgress
                  ? `${t('citizenUpgrade.nextActionUploadAfter')} ${nextInProgress.reference_no} (${nextInProgress.problem})`
                  : nextAssigned
                  ? `Start work on ${nextAssigned.reference_no} (${nextAssigned.problem})`
                  : nextUnclaimed
                  ? `${t('citizenUpgrade.nextActionClaimQueue')} (${unclaimedTasks.length})`
                  : t('citizenUpgrade.nextActionAllClear')}
              </div>
            </div>
            {nextInProgress ? (
              <Button size="sm" variant="primary" className="min-h-[44px] shrink-0" onClick={() => handleOpenResolveModal(nextInProgress)}>
                <Camera className="w-4 h-4 mr-1.5" /> Report Complete
              </Button>
            ) : nextAssigned ? (
              <Button size="sm" variant="primary" className="min-h-[44px] shrink-0" onClick={() => handleStartWork(nextAssigned)}>
                <Play className="w-4 h-4 mr-1.5" /> Start Work
              </Button>
            ) : nextUnclaimed ? (
              <Button size="sm" variant="primary" className="min-h-[44px] shrink-0" onClick={() => handleStartWork(nextUnclaimed)}>
                <Play className="w-4 h-4 mr-1.5" /> Claim &amp; Start
              </Button>
            ) : null}
          </div>
        );
      })()}

      {/* Workload Stats */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        <StatCard
          label={tStatus('Assigned')}
          value={assignedCount}
          context={t('staffWorkspace.assignedQueue')}
          trend={tStatus('Assigned')}
          icon={Clock}
        />
        <StatCard
          label={t('staffWorkspace.inProgress')}
          value={inProgressCount}
          context={tStatus('In Progress')}
          trend={t('staffWorkspace.inProgress')}
          icon={Play}
        />
        <StatCard
          label={t('staffWorkspace.onHold')}
          value={onHoldCount}
          context={tStatus('On Hold')}
          trend={t('staffWorkspace.onHold')}
          icon={Pause}
        />
        <StatCard
          label={t('staffWorkspace.pendingVerify')}
          value={pendingVerifyCount}
          context={tStatus('Resolved - Pending Verification')}
          trend={t('staffWorkspace.pendingVerify')}
          icon={CheckCircle2}
        />
        <StatCard
          label={t('citizenUpgrade.staffCompletedCount')}
          value={closedCount}
          context={tStatus('Closed')}
          trend={tStatus('Closed')}
          icon={ShieldCheck}
        />
      </div>

      {/* Queue Segmentation Tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-[var(--rule)] pb-2">
        <button
          onClick={() => setActiveQueueTab('my_tasks')}
          className={`min-h-[40px] px-3 py-1.5 rounded-[4px] text-xs font-semibold transition-colors flex items-center gap-1.5 cursor-pointer ${
            activeQueueTab === 'my_tasks'
              ? 'bg-[var(--survey-green)] text-white'
              : 'bg-[var(--sheet)] border border-[var(--rule)] text-[var(--ink-2)] hover:bg-[var(--paper)]'
          }`}
        >
          <span>{t('citizenUpgrade.staffTabMyTasks')}</span>
          <span className={`px-1.5 py-0.5 rounded-[2px] font-mono text-[10px] ${
            activeQueueTab === 'my_tasks' ? 'bg-white/20 text-white' : 'bg-[var(--paper)] text-[var(--ink)]'
          }`}>
            {myTasks.length}
          </span>
        </button>

        <button
          onClick={() => setActiveQueueTab('unclaimed')}
          className={`min-h-[40px] px-3 py-1.5 rounded-[4px] text-xs font-semibold transition-colors flex items-center gap-1.5 cursor-pointer ${
            activeQueueTab === 'unclaimed'
              ? 'bg-[var(--survey-green)] text-white'
              : 'bg-[var(--sheet)] border border-[var(--rule)] text-[var(--ink-2)] hover:bg-[var(--paper)]'
          }`}
        >
          <span>{t('citizenUpgrade.staffTabDispatch')}</span>
          <span className={`px-1.5 py-0.5 rounded-[2px] font-mono text-[10px] ${
            activeQueueTab === 'unclaimed' ? 'bg-white/20 text-white' : 'bg-[var(--paper)] text-[var(--ink)]'
          }`}>
            {unclaimedTasks.length}
          </span>
        </button>

        <button
          onClick={() => setActiveQueueTab('all')}
          className={`min-h-[40px] px-3 py-1.5 rounded-[4px] text-xs font-semibold transition-colors flex items-center gap-1.5 cursor-pointer ${
            activeQueueTab === 'all'
              ? 'bg-[var(--survey-green)] text-white'
              : 'bg-[var(--sheet)] border border-[var(--rule)] text-[var(--ink-2)] hover:bg-[var(--paper)]'
          }`}
        >
          <span>{t('citizenUpgrade.staffTabAll')} ({user?.department || ''})</span>
          <span className={`px-1.5 py-0.5 rounded-[2px] font-mono text-[10px] ${
            activeQueueTab === 'all' ? 'bg-white/20 text-white' : 'bg-[var(--paper)] text-[var(--ink)]'
          }`}>
            {complaints.length}
          </span>
        </button>
      </div>

      {/* Assigned Tasks Table & Mobile Cards */}
      <Card
        title={
          activeQueueTab === 'my_tasks'
            ? `${t('citizenUpgrade.staffTabMyTasks')} (${myTasks.length})`
            : activeQueueTab === 'unclaimed'
            ? `${t('citizenUpgrade.staffTabDispatch')} (${unclaimedTasks.length})`
            : `${t('citizenUpgrade.staffTabAll')} (${complaints.length})`
        }
        subtitle={t('staffWorkspace.subtitle')}
      >
        {loading ? (
          <SkeletonList rows={3} />
        ) : displayedTasks.length === 0 ? (
          <EmptyState
            title={t('staffWorkspace.assignedQueue')}
            description={
              activeQueueTab === 'my_tasks'
                ? t('citizenUpgrade.nextActionClaimQueue')
                : t('citizenUpgrade.nextActionAllClear')
            }
          />
        ) : (
          <>
          {/* Mobile Field Worker Card Stack (< md) */}
          <div className="md:hidden space-y-3">
            {displayedTasks.map((item) => {
              const isAssignedToMe = item.assigned_staff_id === user?.id;
              const isUnclaimedQueue = !item.assigned_staff_id;
              const rowPriorityBorder =
                item.priority === 'Emergency'
                  ? 'border-l-4 border-l-[var(--brick)]'
                  : item.priority === 'High'
                  ? 'border-l-4 border-l-[var(--ochre)]'
                  : 'border-l-4 border-l-[var(--rule)]';
              return (
                <div
                  key={item.id}
                  className={`p-4 bg-[var(--sheet)] border border-[var(--rule)] rounded-[4px] space-y-3 ${rowPriorityBorder}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => handleOpenCaseDetail(item)}
                      className="font-mono text-xs font-bold text-[var(--survey-green)] underline flex items-center gap-1 cursor-pointer"
                    >
                      <span>{item.reference_no}</span>
                      <Eye className="w-3.5 h-3.5" />
                    </button>
                    <StatusBadge status={item.status} />
                  </div>
                  <div>
                    <div className="font-serif font-semibold text-sm text-[var(--ink)]">{item.problem}</div>
                    <div className="text-xs text-[var(--ink-2)] mt-0.5">{item.incident_address} {item.borough ? `• ${item.borough}` : ''}</div>
                    {item.location_type && (
                      <div className="text-[11px] text-[var(--ink-2)] mt-0.5">
                        <span className="font-medium">{t('staffWorkspace.locationTypeLabel')}:</span> {item.location_type}
                      </div>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-[var(--ink-2)]">
                    <span>Priority: {item.priority}</span>
                    {item.latitude && item.longitude && (
                      <a
                        href={`https://www.google.com/maps/search/?api=1&query=${item.latitude},${item.longitude}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-[var(--survey-green)] underline inline-flex items-center gap-1"
                      >
                        <ExternalLink className="w-3 h-3" /> {t('citizenUpgrade.openInMaps')}
                      </a>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-2 pt-2 border-t border-[var(--rule)]">
                    {isUnclaimedQueue && (
                      <Button size="sm" variant="primary" className="min-h-[48px] flex-1" onClick={() => handleStartWork(item)}>
                        <Play className="w-4 h-4 mr-1" /> {t('citizenUpgrade.staffClaimStart')}
                      </Button>
                    )}
                    {isAssignedToMe && item.status === 'Assigned' && (
                      <Button size="sm" variant="primary" className="min-h-[48px] flex-1" onClick={() => handleStartWork(item)}>
                        <Play className="w-4 h-4 mr-1" /> {t('citizenUpgrade.staffStartWork')}
                      </Button>
                    )}
                    {isAssignedToMe && item.status === 'In Progress' && (
                      <>
                        <Button
                          size="sm"
                          variant="outline"
                          className="min-h-[48px]"
                          onClick={() => {
                            setSelectedCase(item);
                            setModalType('hold');
                            setHoldReason('');
                          }}
                        >
                          <Pause className="w-4 h-4 mr-1" /> {t('citizenUpgrade.staffPutOnHold')}
                        </Button>
                        <Button size="sm" variant="primary" className="min-h-[48px] flex-1" onClick={() => handleOpenResolveModal(item)}>
                          <CheckCircle2 className="w-4 h-4 mr-1" /> {t('citizenUpgrade.staffReportComplete')}
                        </Button>
                      </>
                    )}
                    {isAssignedToMe && item.status === 'On Hold' && (
                      <Button size="sm" variant="primary" className="min-h-[48px] flex-1" onClick={() => handleResumeWork(item)}>
                        <Play className="w-4 h-4 mr-1" /> {t('citizenUpgrade.staffResumeWork')}
                      </Button>
                    )}
                    <Button size="sm" variant="outline" className="min-h-[48px]" onClick={() => handleOpenCaseDetail(item)}>
                      <Eye className="w-4 h-4" />
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="hidden md:block overflow-x-auto -mx-5 -my-5">
            <table className="w-full min-w-[1020px] text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-[var(--rule)] bg-[var(--paper)] text-[var(--ink-2)]">
                  <th className="px-5 py-3 font-mono text-[11px] uppercase tracking-wider w-[130px] whitespace-nowrap">{t('citizenDashboard.refLabel')}</th>
                  <th className="px-3 py-3 font-mono text-[11px] uppercase tracking-wider w-[200px]">{t('common.category')}</th>
                  <th className="px-3 py-3 font-mono text-[11px] uppercase tracking-wider w-[170px]">{t('common.location')}</th>
                  <th className="px-3 py-3 font-mono text-[11px] uppercase tracking-wider w-[160px]">{t('common.priority')}</th>
                  <th className="px-3 py-3 font-mono text-[11px] uppercase tracking-wider w-[140px]">{t('common.status')}</th>
                  <th className="px-3 py-3 font-mono text-[11px] uppercase tracking-wider w-[100px] whitespace-nowrap">{t('citizenDashboard.etaLabel')}</th>
                  <th className="px-5 py-3 font-mono text-[11px] uppercase tracking-wider text-right w-[240px] whitespace-nowrap">{t('common.actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#ECEAE2]">
                {displayedTasks.map((item) => {
                  const isAssignedToMe = item.assigned_staff_id === user?.id;
                  const isUnclaimedQueue = !item.assigned_staff_id;
                  const isAssignedToOther = item.assigned_staff_id && !isAssignedToMe;

                  const rowPriorityBorder =
                    item.priority === 'Emergency'
                      ? 'border-l-4 border-l-[var(--brick)]'
                      : item.priority === 'High'
                      ? 'border-l-4 border-l-[var(--ochre)]'
                      : 'border-l-4 border-l-transparent';

                  return (
                    <tr key={item.id} className={`hover:bg-[var(--paper)]/75 transition-colors ${rowPriorityBorder}`}>
                      <td className="px-5 py-3 font-mono font-semibold text-[#254A40] whitespace-nowrap">
                        <button
                          onClick={() => handleOpenCaseDetail(item)}
                          className="hover:underline text-left cursor-pointer flex items-center gap-1"
                          title={`Inspect ${item.reference_no}`}
                        >
                          <span>{item.reference_no}</span>
                          <Eye className="w-3 h-3 text-[#68716A]" />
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
                      <td className="px-3 py-3 max-w-[160px]">
                        <div className="flex flex-col gap-0.5">
                          <div className="truncate">
                            {isAssignedToMe ? (
                              <span className="text-[#254A40] font-semibold text-[11px]">Assigned to You</span>
                            ) : isUnclaimedQueue ? (
                              <span className="text-[#8F6A2A] font-semibold text-[11px]">Department Queue</span>
                            ) : (
                              <span className="text-[#68716A] text-[11px] truncate" title={`Assigned to ${item.assigned_staff_name}`}>
                                {item.assigned_staff_name || 'Colleague'}
                              </span>
                            )}
                          </div>
                          <div>
                            <span className={`px-2 py-0.5 rounded text-[10px] font-semibold inline-block whitespace-nowrap ${
                              item.priority === 'Emergency'
                                ? 'bg-[#B4483E]/15 text-[#B4483E] border border-[#B4483E]/30'
                                : item.priority === 'High'
                                ? 'bg-[#C59A52]/15 text-[#8F6A2A] border border-[#C59A52]/30'
                                : 'bg-[#ECEAE2] text-[#68716A]'
                            }`}>
                              {item.priority}
                            </span>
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
                          {/* Case 1: Unclaimed department queue complaint */}
                          {isUnclaimedQueue && (
                            <Button
                              size="xs"
                              variant="primary"
                              onClick={() => handleStartWork(item)}
                              title={t('citizenUpgrade.staffClaimStart')}
                            >
                              <Play className="w-3 h-3 mr-1" /> {t('citizenUpgrade.staffClaimStart')}
                            </Button>
                          )}

                          {/* Case 2: Assigned to current officer */}
                          {isAssignedToMe && item.status === 'Assigned' && (
                            <Button
                              size="xs"
                              variant="primary"
                              onClick={() => handleStartWork(item)}
                            >
                              <Play className="w-3 h-3 mr-1" /> {t('citizenUpgrade.staffStartWork')}
                            </Button>
                          )}

                          {isAssignedToMe && item.status === 'In Progress' && (
                            <>
                              <Button
                                size="xs"
                                variant="outline"
                                onClick={() => {
                                  setSelectedCase(item);
                                  setModalType('hold');
                                  setHoldReason('');
                                }}
                              >
                                <Pause className="w-3 h-3 mr-1" /> {t('citizenUpgrade.staffPutOnHold')}
                              </Button>
                              <Button
                                size="xs"
                                variant="primary"
                                onClick={() => handleOpenResolveModal(item)}
                              >
                                <CheckCircle2 className="w-3 h-3 mr-1" /> {t('citizenUpgrade.staffReportComplete')}
                              </Button>
                            </>
                          )}

                          {isAssignedToMe && item.status === 'On Hold' && (
                            <Button
                              size="xs"
                              variant="primary"
                              onClick={() => handleResumeWork(item)}
                            >
                              <Play className="w-3 h-3 mr-1" /> {t('citizenUpgrade.staffResumeWork')}
                            </Button>
                          )}

                          {isAssignedToMe && item.status === 'Resolved - Pending Verification' && (
                            <span className="text-[11px] text-[var(--leaf)] font-medium bg-[var(--leaf)]/10 px-2 py-0.5 rounded-[2px]">
                              {t('citizenUpgrade.staffPendingAdmin')}
                            </span>
                          )}

                          {/* Case 3: Assigned to another colleague */}
                          {isAssignedToOther && (
                            <span className="text-[11px] text-[#68716A] italic px-1">
                              Assigned to colleague
                            </span>
                          )}

                          {/* Add Note Button */}
                          <Button
                            size="xs"
                            variant="ghost"
                            title="Add Note"
                            onClick={() => {
                              setSelectedCase(item);
                              setModalType('note');
                              setNoteComment('');
                            }}
                          >
                            <FileText className="w-3.5 h-3.5" />
                          </Button>

                          {/* Inspect Detail Button */}
                          <Button
                            size="xs"
                            variant="ghost"
                            title="Inspect Case Details & Timeline"
                            onClick={() => handleOpenCaseDetail(item)}
                          >
                            <ChevronRight className="w-3.5 h-3.5" />
                          </Button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          </>
        )}
      </Card>

      {/* Case Details & Audit Timeline Modal (Centered Desktop / Bottom Sheet Mobile, Sticky Header & Footer) */}
      {inspectingCase && createPortal(
        <div
          className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center bg-[#101820]/65 backdrop-blur-xs p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => setInspectingCase(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-[var(--sheet)] border border-[var(--rule)] rounded-t-[8px] sm:rounded-[6px] w-full sm:w-[min(740px,calc(100vw-32px))] max-h-[95dvh] sm:max-h-[calc(100dvh-32px)] flex flex-col overflow-hidden shadow-2xl"
          >
            {/* A. Sticky Header */}
            <div className="shrink-0 px-5 py-3.5 border-b border-[var(--rule)] bg-[var(--paper)]/70 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-sm font-bold text-[#254A40]">
                    {inspectingCase.reference_no}
                  </span>
                  <span className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                    inspectingCase.priority === 'Emergency'
                      ? 'bg-[#B4483E]/15 text-[#B4483E]'
                      : inspectingCase.priority === 'High'
                      ? 'bg-[#C59A52]/15 text-[#8F6A2A]'
                      : 'bg-[#ECEAE2] text-[#68716A]'
                  }`}>
                    {inspectingCase.priority}
                  </span>
                  <StatusBadge status={inspectingCase.status} />
                </div>
                <h3 className="text-base font-serif font-bold text-[var(--ink)] mt-1 truncate">
                  {inspectingCase.problem}
                </h3>
                <p className="text-xs text-[var(--ink-2)] truncate">
                  {inspectingCase.problem_detail} — {inspectingCase.incident_address}{inspectingCase.borough ? `, ${inspectingCase.borough}` : ''}
                </p>
              </div>
              <button
                type="button"
                aria-label={t('common.close')}
                onClick={() => setInspectingCase(null)}
                className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-[4px] text-[var(--ink-2)] hover:text-[var(--ink)] hover:bg-[var(--paper)] cursor-pointer shrink-0"
                title={t('common.close')}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* B/C/D. Scrollable Body */}
            <div ref={detailBodyRef} className="flex-1 min-h-0 overflow-y-auto px-5 py-4 space-y-4">
              {detailLoading ? (
                <div className="py-8 text-center text-xs text-[var(--ink-2)]">
                  {t('staffWorkspace.loadingDetails')}
                </div>
              ) : caseDetail ? (
                <>
                  {/* Check for Admin Rejection in History */}
                  {(() => {
                    const hist = caseDetail.history || [];
                    const lastRej = [...hist].reverse().find((h) => h.action === 'Resolution Rejected');
                    if (lastRej && caseDetail.complaint.status === 'In Progress') {
                      return (
                        <div className="p-3.5 bg-[#B5452B]/10 border-l-2 border-l-[#B5452B] border border-[#B5452B]/35 rounded-[2px] text-xs space-y-1">
                          <div className="font-semibold text-[#B5452B] flex items-center gap-1.5">
                            <AlertTriangle className="w-4 h-4 text-[#B5452B]" />
                            {t('staffWorkspace.reworkAlertTitle')}
                          </div>
                          <p className="text-[var(--ink)]">
                            <strong>{t('staffWorkspace.reworkPrevReason')}</strong> {lastRej.comment || 'Field rework required.'}
                          </p>
                          <span className="text-[11px] font-mono text-[var(--ink-2)] block">
                            {lastRej.created_at} • {lastRej.actor_name}
                          </span>
                        </div>
                      );
                    }
                    return null;
                  })()}

                  {/* Citizen Description */}
                  <div>
                    <h4 className="text-xs font-semibold text-[var(--ink)] mb-1">
                      {t('staffWorkspace.citizenDescriptionLabel')}
                    </h4>
                    <p className="text-xs text-[var(--ink)] p-3 bg-white border border-[var(--rule)] rounded-[4px] leading-relaxed">
                      {caseDetail.complaint.description || t('staffWorkspace.noDescription')}
                    </p>
                  </div>

                  {/* Compact Complaint Summary Grid */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 p-3.5 bg-[var(--paper)] rounded-[4px] border border-[var(--rule)] text-xs">
                    <div>
                      <span className="text-[11px] text-[var(--ink-2)] block">{t('staffWorkspace.departmentLabel')}</span>
                      <span className="font-semibold text-[var(--ink)]">
                        {caseDetail.complaint.assigned_department || t('staffWorkspace.unassigned')}
                      </span>
                    </div>
                    <div>
                      <span className="text-[11px] text-[var(--ink-2)] block">{t('staffWorkspace.assignedOfficerLabel')}</span>
                      <span className="font-semibold text-[var(--ink)]">
                        {caseDetail.complaint.assigned_staff_name || t('staffWorkspace.unassigned')}
                      </span>
                    </div>
                    <div>
                      <span className="text-[11px] text-[var(--ink-2)] block">{t('staffWorkspace.reportedOnLabel')}</span>
                      <span className="font-semibold text-[var(--ink)] font-mono">{caseDetail.complaint.created_at}</span>
                    </div>
                    <div>
                      <span className="text-[11px] text-[var(--ink-2)] block">{t('staffWorkspace.locationTypeLabel')}</span>
                      <span className="font-semibold text-[#254A40]">
                        {caseDetail.complaint.location_type || '—'}
                      </span>
                    </div>
                    <div>
                      <span className="text-[11px] text-[var(--ink-2)] block">{t('staffWorkspace.boroughLabel')}</span>
                      <span className="font-semibold text-[var(--ink)]">
                        {caseDetail.complaint.borough || '—'}
                        {caseDetail.complaint.ward ? ` (${caseDetail.complaint.ward})` : ''}
                      </span>
                    </div>
                    <div>
                      <span className="text-[11px] text-[var(--ink-2)] block">{t('staffWorkspace.zipLabel')}</span>
                      <span className="font-semibold text-[var(--ink)] font-mono">
                        {caseDetail.complaint.incident_zip || '—'}
                      </span>
                    </div>
                    <div className="sm:col-span-2">
                      <span className="text-[11px] text-[var(--ink-2)] block">{t('staffWorkspace.addressLabel')}</span>
                      <span className="font-semibold text-[var(--ink)]">
                        {caseDetail.complaint.incident_address || '—'}
                      </span>
                    </div>
                    <div>
                      <span className="text-[11px] text-[var(--ink-2)] block">{t('staffWorkspace.aiEstimateLabel')}</span>
                      <span className="font-semibold font-mono text-[#254A40]">
                        ~{caseDetail.complaint.predicted_duration_hours ? caseDetail.complaint.predicted_duration_hours.toFixed(1) : '—'} hrs
                      </span>
                    </div>
                    <div className="sm:col-span-2 lg:col-span-3 pt-2 border-t border-[var(--rule)]">
                      <span className="text-[11px] text-[var(--ink-2)] block mb-0.5">{t('staffWorkspace.gpsLabel')}</span>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-[var(--ink)]">
                          {caseDetail.complaint.latitude != null && caseDetail.complaint.longitude != null
                            ? `${Number(caseDetail.complaint.latitude).toFixed(4)}, ${Number(caseDetail.complaint.longitude).toFixed(4)}`
                            : t('staffWorkspace.notProvided')}
                        </span>
                        {caseDetail.complaint.location_source && (
                          <span className="px-1.5 py-0.5 rounded bg-white border border-[var(--rule)] font-mono text-[10px] text-[var(--ink-2)]">
                            {caseDetail.complaint.location_source}
                            {caseDetail.complaint.gps_accuracy ? ` (±${Math.round(caseDetail.complaint.gps_accuracy)}m)` : ''}
                          </span>
                        )}
                        {caseDetail.complaint.latitude != null && caseDetail.complaint.longitude != null && (
                          <a
                            href={`https://www.google.com/maps/search/?api=1&query=${caseDetail.complaint.latitude},${caseDetail.complaint.longitude}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[11px] font-mono font-semibold text-[var(--survey-green)] underline hover:text-[var(--survey-green-ink)]"
                          >
                            <ExternalLink className="w-3 h-3" />
                            {t('citizenUpgrade.openInMaps')}
                          </a>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Completion Details (if present) */}
                  {caseDetail.complaint.resolution_notes && (
                    <div className="p-3 bg-[#367454]/10 border border-[#367454]/30 rounded-[4px] text-xs space-y-1">
                      <span className="font-semibold text-[#367454] block">{t('staffWorkspace.fieldCompletionReport')}</span>
                      <p className="text-[var(--ink)]">{caseDetail.complaint.resolution_notes}</p>
                      {caseDetail.complaint.completion_details && (
                        <p className="text-[var(--ink-2)] text-[11px]">
                          <strong>{t('staffWorkspace.techDetailsPrefix')}</strong> {caseDetail.complaint.completion_details}
                        </p>
                      )}
                    </div>
                  )}

                  {/* C. Uploaded Evidence Gallery (Separated Citizen BEFORE & Worker AFTER) */}
                  {caseDetail.evidence && caseDetail.evidence.length > 0 && (() => {
                    const beforeList = caseDetail.before_evidence || caseDetail.evidence.filter((e) => e.evidence_stage === 'CITIZEN_BEFORE');
                    const afterList = caseDetail.after_evidence || caseDetail.evidence.filter((e) => e.evidence_stage !== 'CITIZEN_BEFORE');
                    return (
                      <div className="space-y-3">
                        {beforeList.length > 0 && (
                          <div>
                            <h4 className="text-xs font-semibold text-[var(--ink)] mb-2 flex items-center justify-between">
                              <span className="flex items-center gap-1.5">
                                <ImageIcon className="w-3.5 h-3.5 text-[#8F6A2A]" />
                                {t('staffWorkspace.citizenBeforePhotos', { count: beforeList.length })}
                              </span>
                              <span className="text-[11px] text-[var(--ink-2)] font-normal">{t('common.view')}</span>
                            </h4>
                            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                              {beforeList.map((ev) => (
                                <EvidencePlate
                                  key={ev.id}
                                  evidence={ev}
                                  stageLabel="BEFORE"
                                  onClick={() => setZoomedImage(ev)}
                                />
                              ))}
                            </div>
                          </div>
                        )}

                        {afterList.length > 0 && (
                          <div>
                            <h4 className="text-xs font-semibold text-[var(--ink)] mb-2 flex items-center justify-between">
                              <span className="flex items-center gap-1.5">
                                <ImageIcon className="w-3.5 h-3.5 text-[var(--survey-green)]" />
                                {t('staffWorkspace.workerAfterPhotos', { count: afterList.length })}
                              </span>
                              <span className="text-[11px] text-[var(--ink-2)] font-normal">{t('common.view')}</span>
                            </h4>
                            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                              {afterList.map((ev) => (
                                <EvidencePlate
                                  key={ev.id}
                                  evidence={ev}
                                  stageLabel="AFTER"
                                  onClick={() => setZoomedImage(ev)}
                                />
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })()}

                  {/* D. Chronological Audit Timeline (single modal scroll, no nested scrollbar) */}
                  <div>
                    <h4 className="text-xs font-semibold text-[var(--ink)] mb-2">
                      {t('staffWorkspace.auditTimeline')}
                    </h4>
                    <div className="space-y-2">
                      {(caseDetail.history || []).map((h) => (
                        <div key={h.id} className="p-2.5 bg-white border border-[var(--rule)] rounded-[4px] text-xs space-y-1">
                          <div className="flex items-center justify-between gap-2 text-[11px]">
                            <span className="font-semibold text-[#254A40]">{h.action}</span>
                            <span className="text-[var(--ink-2)] font-mono shrink-0">{h.created_at}</span>
                          </div>
                          {h.comment && (
                            <p className="text-[var(--ink)] text-[11px]">{h.comment}</p>
                          )}
                          <span className="text-[10px] text-[var(--ink-2)] block">
                            {h.actor_name} ({h.actor_role})
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                </>
              ) : (
                <div className="py-8 text-center text-xs text-[#B4483E]">
                  {t('staffWorkspace.failedDetails')}
                </div>
              )}
            </div>

            {/* E. Sticky Footer with Authorised Worker Actions */}
            {caseDetail && (
              <div className="shrink-0 px-5 py-3 border-t border-[var(--rule)] bg-[var(--sheet)] flex flex-wrap items-center justify-end gap-2">
                {caseDetail.complaint.assigned_staff_id === user?.id && caseDetail.complaint.status === 'Assigned' && (
                  <Button size="sm" variant="primary" onClick={() => handleStartWork(caseDetail.complaint)}>
                    <Play className="w-3.5 h-3.5 mr-1" /> {t('citizenUpgrade.staffStartWork')}
                  </Button>
                )}
                {caseDetail.complaint.assigned_staff_id === user?.id && caseDetail.complaint.status === 'On Hold' && (
                  <Button size="sm" variant="primary" onClick={() => handleResumeWork(caseDetail.complaint)}>
                    <Play className="w-3.5 h-3.5 mr-1" /> {t('citizenUpgrade.staffResumeWork')}
                  </Button>
                )}
                {caseDetail.complaint.assigned_staff_id === user?.id && caseDetail.complaint.status === 'In Progress' && (
                  <>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setSelectedCase(caseDetail.complaint);
                        setModalType('hold');
                        setHoldReason('');
                      }}
                    >
                      <Pause className="w-3.5 h-3.5 mr-1" /> {t('citizenUpgrade.staffPutOnHold')}
                    </Button>
                    <Button
                      size="sm"
                      variant="primary"
                      onClick={() => handleOpenResolveModal(caseDetail.complaint)}
                    >
                      <CheckCircle2 className="w-3.5 h-3.5 mr-1" /> {t('staffWorkspace.reportComplete')}
                    </Button>
                  </>
                )}
                {caseDetail.complaint.status === 'Resolved - Pending Verification' && (
                  <span className="text-xs text-[#367454] bg-[#367454]/10 px-3 py-1.5 rounded-[4px] font-medium flex items-center gap-1.5 mr-auto">
                    <ShieldCheck className="w-4 h-4 shrink-0" /> {t('staffWorkspace.awaitingVerification')}
                  </span>
                )}
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    if (onNavigate) {
                      onNavigate('track', caseDetail.complaint.reference_no);
                    }
                  }}
                >
                  <ExternalLink className="w-3.5 h-3.5 mr-1" /> {t('staffWorkspace.publicTracker')}
                </Button>
              </div>
            )}
          </div>
        </div>,
        document.body
      )}

      {/* Zoomed Image Lightbox */}
      {zoomedImage && createPortal(
        <div
          className="fixed inset-0 z-[110] flex items-center justify-center bg-black/80 backdrop-blur-xs p-4"
          onClick={() => setZoomedImage(null)}
        >
          <div className="max-w-3xl w-full bg-white rounded-xl overflow-hidden shadow-2xl p-4 space-y-3" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between border-b border-[#DCDDD4] pb-2">
              <span className="text-xs font-semibold text-[#252C29] truncate">
                {zoomedImage.original_filename}
              </span>
              <button
                onClick={() => setZoomedImage(null)}
                className="text-[#68716A] hover:text-[#252C29] p-1 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex justify-center bg-black/5 rounded-lg overflow-hidden max-h-[70vh]">
              <AuthenticatedImage
                evidenceId={zoomedImage.id}
                alt={zoomedImage.original_filename}
                className="max-h-[70vh] object-contain w-auto h-auto"
              />
            </div>
            <div className="flex items-center justify-between text-[11px] text-[#68716A] pt-1">
              <span>Size: {(zoomedImage.file_size / 1024).toFixed(0)} KB</span>
              <span>Uploaded: {zoomedImage.created_at}</span>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Main Operational Action Modal (Hold, Note, or Phase 3 Stage 2 Evidence Upload) via Portal */}
      {modalType && selectedCase && createPortal(
        <div
          className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center bg-[#101820]/65 backdrop-blur-xs p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => !submittingAction && setModalType(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-[var(--sheet)] border border-[var(--rule)] rounded-t-[6px] sm:rounded-[6px] w-full sm:w-[min(680px,calc(100vw-32px))] max-h-[95dvh] sm:max-h-[calc(100dvh-32px)] flex flex-col overflow-hidden shadow-2xl"
          >
            {/* Sticky Header */}
            <div className="shrink-0 flex items-start justify-between border-b border-[var(--rule)] px-5 py-3 bg-[var(--paper)]/70">
              <div className="min-w-0">
                <h3 className="text-base font-serif font-bold text-[var(--ink)] truncate">
                  {modalType === 'hold' && t('staffWorkspace.modalHoldTitle', { ref: selectedCase.reference_no })}
                  {modalType === 'resolve' && t('staffWorkspace.modalResolveTitle', { ref: selectedCase.reference_no })}
                  {modalType === 'note' && t('staffWorkspace.modalNoteTitle', { ref: selectedCase.reference_no })}
                </h3>
                <span className="text-xs text-[var(--ink-2)] truncate block">
                  {selectedCase.problem} • {selectedCase.incident_address}
                </span>
              </div>
              <button
                type="button"
                aria-label={t('common.close')}
                onClick={() => setModalType(null)}
                className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-[4px] text-[var(--ink-2)] hover:text-[var(--ink)] hover:bg-[var(--paper)] p-1 cursor-pointer shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleModalSubmit} className="flex flex-col flex-1 min-h-0">
              <div ref={actionModalBodyRef} className="flex-1 min-h-0 overflow-y-auto px-5 py-3.5 space-y-3">
              {/* Case 1: Hold Modal */}
              {modalType === 'hold' && (
                <>
                  <div>
                    <label className="block text-xs font-semibold text-[#252C29] mb-1">
                      Reason for Pause / Operational Blocker <span className="text-[#B4483E]">*</span>
                    </label>
                    <textarea
                      value={holdReason}
                      onChange={(e) => setHoldReason(e.target.value)}
                      rows={3}
                      placeholder="e.g. Inclement weather halting paving, waiting on utility shutoff, contractor parts delay..."
                      className="w-full text-xs px-3 py-2 bg-white border border-[#DCDDD4] rounded-md focus:border-[#254A40] text-[#252C29]"
                      required
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#252C29] mb-1">
                      Expected Resumption Date (Optional)
                    </label>
                    <input
                      type="date"
                      value={holdUntil}
                      onChange={(e) => setHoldUntil(e.target.value)}
                      className="w-full text-xs px-3 py-2 bg-white border border-[#DCDDD4] rounded-md focus:border-[#254A40] text-[#252C29]"
                    />
                  </div>
                </>
              )}

              {/* Case 2: Phase 3 Stage 2 Completion Evidence Upload Form */}
              {modalType === 'resolve' && (
                <div className="space-y-4">
                  {/* Prominent Admin Rejection Alert if applicable */}
                  {rejectionNotice && (
                    <div className="p-3 bg-[#C59A52]/15 border border-[#C59A52]/40 rounded-lg text-xs space-y-1">
                      <div className="font-semibold text-[#8F6A2A] flex items-center gap-1.5">
                        <AlertTriangle className="w-4 h-4 text-[#8F6A2A]" />
                        Admin Rework Instructions
                      </div>
                      <p className="text-[#252C29]">
                        <strong>Previous Rejection Reason:</strong> {rejectionNotice.reason}
                      </p>
                      <span className="text-[11px] text-[#68716A] block">
                        Rejected on {rejectionNotice.date}. Please perform necessary field corrections and upload new evidence photos below.
                      </span>
                    </div>
                  )}

                  {/* Prior Evidence Thumbnails if rework */}
                  {priorEvidence.length > 0 && (
                    <div>
                      <span className="text-[11px] font-semibold text-[#68716A] block mb-1">
                        Previously Uploaded Evidence ({priorEvidence.length})
                      </span>
                      <div className="flex gap-2 overflow-x-auto pb-1">
                        {priorEvidence.map((ev) => (
                          <div key={ev.id} className="w-16 h-16 shrink-0 rounded border border-[#DCDDD4] overflow-hidden">
                            <AuthenticatedImage
                              evidenceId={ev.id}
                              alt={ev.original_filename}
                              className="w-full h-full object-cover"
                            />
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Required Work Report Notes (with Reusable Voice-to-Text) */}
                  <div>
                    <label className="block text-xs font-semibold text-[#252C29] mb-1">
                      {t('staffWorkspace.reportLabel')} <span className="text-[#B4483E]">*</span>
                    </label>
                    <VoiceInput
                      name="resolutionNotes"
                      value={resolutionNotes}
                      onChange={(e) => setResolutionNotes(e.target.value)}
                      rows={2}
                      placeholder={t('staffWorkspace.reportPlaceholder')}
                      required
                      minLength={5}
                      ariaLabel={t('staffWorkspace.reportLabel')}
                    />
                    <div className="flex items-center justify-between text-[11px] text-[#68716A] mt-1">
                      <span>{t('staffWorkspace.minCharsHint')}</span>
                      <span>{t('staffWorkspace.charsCount', { count: resolutionNotes.length })}</span>
                    </div>
                  </div>

                  {/* Optional Technical Details */}
                  <div>
                    <label className="block text-xs font-semibold text-[#252C29] mb-1">
                      {t('staffWorkspace.techDetailsLabel')}
                    </label>
                    <input
                      type="text"
                      value={completionDetails}
                      onChange={(e) => setCompletionDetails(e.target.value)}
                      placeholder={t('staffWorkspace.techDetailsPlaceholder')}
                      className="w-full text-xs px-3 py-2 bg-white border border-[#DCDDD4] rounded-md focus:border-[#254A40] text-[#252C29]"
                    />
                  </div>

                  {/* 2–5 Photos Upload Section */}
                  <div>
                    <div className="p-2.5 mb-2 rounded-md bg-[#C59A52]/10 border border-[#C59A52]/30 text-xs text-[#252C29]">
                      {t('staffWorkspace.mandatoryAfterNotice')} <span className="text-[#B4483E] font-bold">*</span>
                    </div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-xs font-semibold text-[#252C29]">
                        {t('staffWorkspace.afterPhotosLabel')} <span className="text-[#B4483E]">*</span>
                      </label>
                      <span className={`text-[11px] font-mono font-semibold ${evidencePhotos.length >= 2 ? 'text-[#367454]' : 'text-[#B4483E]'}`}>
                        {evidencePhotos.length < 2
                          ? `${evidencePhotos.length}/2 (${t('staffWorkspace.minTwoRequiredShort')})`
                          : t('staffWorkspace.afterPhotosCount', { count: evidencePhotos.length })}
                      </span>
                    </div>

                    {photoError && (
                      <div className="p-2 mb-2 bg-[#B4483E]/10 border border-[#B4483E]/30 rounded text-xs text-[#B4483E] flex items-center gap-1.5">
                        <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                        <span>{photoError}</span>
                      </div>
                    )}

                    {submittingAction && (
                      <div className="p-2 mb-2 bg-[#ECEAE2]/50 border border-[#DCDDD4] rounded text-xs space-y-1">
                        <div className="flex justify-between text-[#254A40] font-medium">
                          <span>{t('staffWorkspace.uploadingAfter')}</span>
                          <span className="font-mono">{uploadProgress}%</span>
                        </div>
                        <div className="w-full h-1.5 bg-[#DCDDD4] rounded-full overflow-hidden">
                          <div
                            className="h-full bg-[#254A40] transition-all duration-200"
                            style={{ width: `${uploadProgress}%` }}
                          />
                        </div>
                      </div>
                    )}

                    {/* Live Photo Counter */}
                    <div className="flex items-center justify-between text-xs px-2.5 py-1.5 bg-[var(--paper)] border border-[var(--rule)] rounded-[4px] mb-2">
                      <span className={`font-mono font-semibold ${evidencePhotos.length >= 2 ? 'text-[var(--leaf)]' : 'text-[#8A5A00]'}`}>
                        {t('citizenUpgrade.afterPhotoCounter', { count: evidencePhotos.length })}
                      </span>
                      {evidencePhotos.length < 2 && (
                        <span className="text-[11px] text-[var(--brick)] font-medium">Min 2</span>
                      )}
                    </div>

                    {/* Previews Grid */}
                    {evidencePhotos.length > 0 && (
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 mb-2">
                        {evidencePhotos.map((item, idx) => (
                          <div key={idx} className="relative group border border-[#DCDDD4] rounded-lg overflow-hidden bg-black/5">
                            <img
                              src={item.previewUrl}
                              alt={item.name}
                              className="w-full h-20 object-cover"
                            />
                            <div className="p-1 bg-white text-[10px] flex items-center justify-between">
                              <span className="truncate max-w-[80px]" title={item.name}>{item.name}</span>
                              <span className="text-[#68716A]">{item.size}</span>
                            </div>
                            <button
                              type="button"
                              onClick={() => handleRemovePhoto(idx)}
                              className="absolute top-1 right-1 bg-black/60 hover:bg-[#B4483E] text-white p-1 rounded-full cursor-pointer transition-colors"
                              title="Remove photo"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Gallery & Camera Controls */}
                    {evidencePhotos.length < 5 && (
                      <div className="space-y-2">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="min-h-[44px] w-full justify-center"
                            onClick={() => fileInputRef.current?.click()}
                          >
                            <Upload className="w-4 h-4 mr-1.5" />
                            {t('camera.uploadFromGallery')}
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="primary"
                            className="min-h-[44px] w-full justify-center"
                            onClick={() => setShowWorkerCamera(true)}
                          >
                            <Camera className="w-4 h-4 mr-1.5" />
                            {t('camera.captureUsingCamera')}
                          </Button>
                        </div>
                        <div className="flex items-center justify-between text-[11px] text-[var(--ink-2)]">
                          <span>{t('staffWorkspace.choosePhotosHint')}</span>
                          <input
                            ref={fileInputRef}
                            type="file"
                            multiple
                            accept="image/jpeg,image/png,image/webp"
                            onChange={handlePhotoSelect}
                            className="hidden"
                          />
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Resolution GPS + Reverse-Geocoded Address Capture */}
                  <div className="p-3 bg-[#ECEAE2]/40 border border-[#DCDDD4] rounded-lg space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[#252C29] flex items-center gap-1.5">
                        <MapPin className="w-3.5 h-3.5 text-[#254A40]" />
                        {t('staffWorkspace.gpsSectionTitle')}
                      </span>
                      <div className="flex items-center gap-2">
                        <Button
                          type="button"
                          size="xs"
                          variant="outline"
                          onClick={handleDetectResolutionLocation}
                          disabled={detectingGps}
                        >
                          {detectingGps ? (
                            <>
                              <RefreshCw className="w-3 h-3 mr-1 animate-spin" /> {t('staffWorkspace.capturingGps')}
                            </>
                          ) : (
                            <>
                              <RefreshCw className="w-3 h-3 mr-1" /> {resolutionGps ? t('staffWorkspace.retryGpsBtn') : t('staffWorkspace.captureGpsBtn')}
                            </>
                          )}
                        </Button>
                        {resolutionGps && (
                          <button
                            type="button"
                            onClick={() => setResolutionGps(null)}
                            className="text-[11px] text-[#B4483E] hover:underline cursor-pointer"
                          >
                            Clear
                          </button>
                        )}
                      </div>
                    </div>

                    {resolutionGps ? (
                      <div className="bg-white p-2.5 rounded border border-[#DCDDD4] space-y-1.5 text-xs">
                        <div>
                          <span className="text-[10px] uppercase font-semibold text-[#68716A] block">
                            Detected Completion Address (Read-Only GPS Provenance)
                          </span>
                          <span className="font-medium text-[#252C29] block mt-0.5">
                            {resolutionGps.resolvingAddress
                              ? 'Resolving street address from coordinates...'
                              : resolutionGps.address || 'Street address could not be resolved (GPS coordinates preserved)'}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-[#254A40] pt-1 border-t border-[#ECEAE2]">
                          <span>
                            {resolutionGps.latitude}, {resolutionGps.longitude}
                          </span>
                          <span>
                            {resolutionGps.accuracy !== null && resolutionGps.accuracy !== undefined
                              ? `GPS accuracy ±${resolutionGps.accuracy} meters`
                              : 'Accuracy unavailable'}
                          </span>
                        </div>
                        {resolutionGps.accuracy !== null &&
                          resolutionGps.accuracy > (geoConfig?.poor_accuracy_threshold_meters || 50) && (
                            <div className="p-2 bg-amber-50 border border-amber-200 rounded text-[11px] text-amber-900 flex items-center gap-1.5">
                              <AlertTriangle className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                              <span>
                                Poor GPS accuracy (±{resolutionGps.accuracy}m &gt; ±{geoConfig?.poor_accuracy_threshold_meters || 50}m). Consider moving outdoors and clicking Retry Location Capture.
                              </span>
                            </div>
                          )}
                      </div>
                    ) : (
                      <p className="text-[11px] text-[#68716A]">
                        {detectingGps
                          ? 'Automatically capturing device GPS coordinates and street address...'
                          : 'GPS coordinates unavailable. Manual addresses cannot be treated as GPS-verified.'}
                      </p>
                    )}

                    {gpsError && (
                      <p className="text-[11px] text-[#B4483E] font-medium">{gpsError}</p>
                    )}
                  </div>

                  {/* Verification Workflow Advisory Notice */}
                  <div className="p-3 bg-[#254A40]/10 border border-[#254A40]/20 rounded-lg text-xs space-y-1">
                    <span className="font-semibold text-[#254A40] flex items-center gap-1.5">
                      <ShieldCheck className="w-4 h-4" /> Two-Party Verification Workflow
                    </span>
                    <p className="text-[#252C29]">
                      Once submitted, this ticket transitions to <strong>Resolved – Pending Verification</strong>. Only an authorized operations administrator can inspect evidence and approve official closure.
                    </p>
                  </div>
                </div>
              )}

              {/* Case 3: Note Modal */}
              {modalType === 'note' && (
                <>
                  <div>
                    <label className="block text-xs font-semibold text-[#252C29] mb-1">
                      Operational Progress Note <span className="text-[#B4483E]">*</span>
                    </label>
                    <textarea
                      value={noteComment}
                      onChange={(e) => setNoteComment(e.target.value)}
                      rows={3}
                      placeholder="Enter status update or inspection finding..."
                      className="w-full text-xs px-3 py-2 bg-white border border-[#DCDDD4] rounded-md focus:border-[#254A40] text-[#252C29]"
                      required
                    />
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      id="isPublicNote"
                      checked={isPublicNote}
                      onChange={(e) => setIsPublicNote(e.target.checked)}
                      className="rounded border-[#DCDDD4] text-[#254A40] focus:ring-[#254A40]"
                    />
                    <label htmlFor="isPublicNote" className="text-xs text-[#252C29]">
                      Make visible on Citizen public tracking timeline
                    </label>
                  </div>
                </>
              )}

              {modalType === 'resolve' && (evidencePhotos.length < 2 || resolutionNotes.trim().length < 5) && (
                <p className="text-[11px] text-[var(--brick)] font-medium">
                  {t('citizenUpgrade.submitDisabledHint')}
                </p>
              )}
              </div>

              <div className="shrink-0 px-5 py-3 bg-[var(--sheet)] border-t border-[var(--rule)] flex justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="min-h-[44px]"
                  onClick={() => setModalType(null)}
                  disabled={submittingAction}
                >
                  {t('common.cancel')}
                </Button>
                  <Button
                    type="submit"
                    variant="primary"
                    size="sm"
                    icon={modalType === 'resolve' ? CheckCircle2 : undefined}
                    loading={submittingAction}
                    className="min-h-[44px]"
                    disabled={submittingAction || (modalType === 'resolve' && (evidencePhotos.length < 2 || resolutionNotes.trim().length < 5))}
                  >
                    {submittingAction
                      ? t('staffWorkspace.submittingBtn')
                      : modalType === 'resolve'
                      ? t('staffWorkspace.submitCompletionBtn')
                      : t('staffWorkspace.saveActionBtn')}
                  </Button>
                </div>
              </form>
            </div>
          </div>,
        document.body
      )}

      <CameraCaptureModal
        isOpen={showWorkerCamera}
        onClose={() => setShowWorkerCamera(false)}
        stageLabel="AFTER WORK EVIDENCE"
        existingGps={resolutionGps}
        onConfirmPhoto={(capturedPhoto) => {
          setPhotoError(null);
          if (evidencePhotos.length >= 5) {
            setPhotoError('Maximum 5 resolution photos are permitted.');
            return;
          }
          setEvidencePhotos((prev) => [...prev, capturedPhoto]);
          if (!resolutionGps && capturedPhoto?.metadata?.latitude != null && capturedPhoto?.metadata?.longitude != null) {
            setResolutionGps({
              latitude: capturedPhoto.metadata.latitude,
              longitude: capturedPhoto.metadata.longitude,
              accuracy: capturedPhoto.metadata.gps_accuracy ?? null,
              captured_at: capturedPhoto.metadata.device_capture_timestamp,
              location_source: 'DEVICE_GPS',
              address: null,
              resolvingAddress: false,
            });
          }
        }}
      />
    </div>
  );
}
