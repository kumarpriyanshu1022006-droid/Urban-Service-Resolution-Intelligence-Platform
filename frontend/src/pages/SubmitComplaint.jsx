import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Send, CheckCircle2, Clock, ArrowRight, ShieldCheck, MapPin, Crosshair, Loader2, X, AlertTriangle, Camera, Upload, RefreshCw } from 'lucide-react';
import Card from '../components/ui/Card';
import Button from '../components/ui/Button';
import Notice from '../components/ui/Notice';
import { submitOperationalComplaintWithEvidence, uploadCitizenEvidence, predictResolutionTime, fetchAddressSuggestions, reverseGeocodeCoordinates, checkComplaintDuplicates, fetchAvailableCategories } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../i18n';
import VoiceInput from '../components/ui/VoiceInput';
import CameraCaptureModal from '../components/ui/CameraCaptureModal';

const BOROUGHS = ['MANHATTAN', 'BROOKLYN', 'QUEENS', 'BRONX', 'STATEN ISLAND'];

export default function SubmitComplaint({ onNavigate }) {
  const { user } = useAuth();
  const { t, tCategory } = useLanguage();
  const [categories, setCategories] = useState([]);
  const [categoriesLoading, setCategoriesLoading] = useState(true);
  const [categoriesError, setCategoriesError] = useState(null);
  const [formData, setFormData] = useState({
    problem: '',
    problem_detail: '',
    borough: 'MANHATTAN',
    incident_address: '',
    incident_zip: '',
    location_type: 'Street/Sidewalk',
    description: '',
    latitude: null,
    longitude: null,
    location_source: 'MANUAL',
    gps_accuracy: null,
    location_captured_at: null,
    formatted_address: null
  });

  const [aiPreview, setAiPreview] = useState(null);
  const [estimating, setEstimating] = useState(false);
  const [estimateError, setEstimateError] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(null);
  const [successResult, setSuccessResult] = useState(null);

  // Citizen BEFORE Photo Evidence States
  const [beforePhotos, setBeforePhotos] = useState([]);
  const [photoError, setPhotoError] = useState(null);
  const [dragActive, setDragActive] = useState(false);
  const [photoUploading, setPhotoUploading] = useState(false);
  const [photoUploadProgress, setPhotoUploadProgress] = useState(0);
  const [photoUploadResult, setPhotoUploadResult] = useState(null);
  const [showCameraModal, setShowCameraModal] = useState(false);
  const photoInputRef = useRef(null);

  const MIN_BEFORE_PHOTOS = 2;
  const MAX_BEFORE_PHOTOS = 5;
  const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
  const ALLOWED_PHOTO_TYPES = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];

  const getPhotoCounterStatus = (count) => {
    if (count === 0) return { label: `0/${MIN_BEFORE_PHOTOS}`, text: t('submitComplaint.counterZero'), tone: 'text-[#B4483E]' };
    if (count === 1) return { label: `1/${MIN_BEFORE_PHOTOS}`, text: t('submitComplaint.counterOne'), tone: 'text-[#8F6A2A]' };
    if (count === 2) return { label: `2/${MAX_BEFORE_PHOTOS}`, text: t('submitComplaint.counterTwo'), tone: 'text-[#367454]' };
    return { label: `${count}/${MAX_BEFORE_PHOTOS}`, text: t('submitComplaint.counterMore'), tone: 'text-[#367454]' };
  };

  const processSelectedFiles = (fileList) => {
    const incoming = Array.from(fileList || []);
    if (!incoming.length) return;
    setPhotoError(null);

    const remaining = MAX_BEFORE_PHOTOS - beforePhotos.length;
    if (remaining <= 0) {
      setPhotoError(`Maximum ${MAX_BEFORE_PHOTOS} problem photos allowed per complaint.`);
      return;
    }

    const accepted = [];
    const errors = [];
    for (const file of incoming) {
      if (accepted.length >= remaining) {
        errors.push(`Limit of ${MAX_BEFORE_PHOTOS} photos reached.`);
        break;
      }
      const lowerName = (file.name || '').toLowerCase();
      const validExt = /\.(jpe?g|png|webp)$/i.test(lowerName);
      if (!ALLOWED_PHOTO_TYPES.includes(file.type) && !validExt) {
        errors.push(`"${file.name}" is unsupported. Use JPG, PNG, or WEBP.`);
        continue;
      }
      if (file.size === 0) {
        errors.push(`"${file.name}" is empty (0 bytes).`);
        continue;
      }
      if (file.size > MAX_PHOTO_BYTES) {
        errors.push(`"${file.name}" exceeds 5 MB (${(file.size / (1024 * 1024)).toFixed(1)} MB).`);
        continue;
      }
      accepted.push({
        file,
        name: file.name,
        size: `${(file.size / 1024).toFixed(0)} KB`,
        previewUrl: URL.createObjectURL(file),
        metadata: { capture_source: 'GALLERY_UPLOAD', is_watermarked: false },
      });
    }

    if (accepted.length > 0) {
      setBeforePhotos((prev) => [...prev, ...accepted]);
    }
    if (errors.length > 0) {
      setPhotoError(errors.join(' '));
    }
  };

  const handleCameraConfirm = (capturedPhoto) => {
    setPhotoError(null);
    if (beforePhotos.length >= MAX_BEFORE_PHOTOS) {
      setPhotoError(`Maximum ${MAX_BEFORE_PHOTOS} problem photos allowed per complaint.`);
      return;
    }
    setBeforePhotos((prev) => [...prev, capturedPhoto]);
  };

  const handleRemoveBeforePhoto = (idx) => {
    setBeforePhotos((prev) => {
      const target = prev[idx];
      if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((_, i) => i !== idx);
    });
    setPhotoError(null);
  };

  const uploadBeforePhotosForRef = async (referenceNo) => {
    if (!beforePhotos.length) return;
    setPhotoUploading(true);
    setPhotoUploadProgress(0);
    setPhotoUploadResult(null);

    const fd = new FormData();
    beforePhotos.forEach((p) => fd.append('photos', p.file));

    const uploadRes = await uploadCitizenEvidence(referenceNo, fd, (pct) => {
      setPhotoUploadProgress(pct);
    });
    setPhotoUploading(false);

    if (uploadRes.success) {
      setPhotoUploadProgress(100);
      setPhotoUploadResult({
        status: 'success',
        count: uploadRes.data?.uploaded_photos_count ?? beforePhotos.length,
        message: uploadRes.data?.message || 'Problem photos uploaded as BEFORE evidence.'
      });
    } else {
      setPhotoUploadResult({
        status: 'error',
        message: uploadRes.error || 'Failed to upload problem photos.'
      });
    }
  };

  // Phase 2: Duplicate Advisory Detection States
  const [duplicateCandidates, setDuplicateCandidates] = useState([]);
  const [showDuplicateModal, setShowDuplicateModal] = useState(false);
  const [pendingPayload, setPendingPayload] = useState(null);

  // Geocoding and Location States
  const [suggestions, setSuggestions] = useState([]);
  const [loadingSuggestions, setLoadingSuggestions] = useState(false);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [detectingLocation, setDetectingLocation] = useState(false);
  const [geoNotice, setGeoNotice] = useState(null);
  const addressContainerRef = useRef(null);
  const locationRequestIdRef = useRef(0);

  const loadCategories = useCallback(async () => {
    setCategoriesLoading(true);
    setCategoriesError(null);
    const res = await fetchAvailableCategories();
    if (res.success) {
      const list = res.data || [];
      setCategories(list);
      const availableList = list.filter((c) => c.available);
      setFormData((prev) => {
        const stillValid = availableList.find((c) => c.category === prev.problem);
        const chosen = stillValid || availableList[0] || null;
        if (!chosen) {
          return { ...prev, problem: '', problem_detail: '' };
        }
        const detailValid = chosen.details && chosen.details.includes(prev.problem_detail);
        return {
          ...prev,
          problem: chosen.category,
          problem_detail: detailValid ? prev.problem_detail : (chosen.details?.[0] || 'General')
        };
      });
    } else {
      setCategories([]);
      setCategoriesError(res.error || t('submitComplaint.categoriesLoadError'));
    }
    setCategoriesLoading(false);
  }, [t]);

  useEffect(() => {
    loadCategories();
  }, [loadCategories]);

  // Active category config (only from live backend categories)
  const availableCategories = categories.filter((c) => c.available);
  const activeCategory = availableCategories.find((c) => c.category === formData.problem) || null;

  const handleCategoryChange = (e) => {
    const selected = e.target.value;
    const cat = availableCategories.find((c) => c.category === selected);
    setFormData((prev) => ({
      ...prev,
      problem: selected,
      problem_detail: cat && cat.details.length > 0 ? cat.details[0] : 'General'
    }));
    setAiPreview(null);
    setEstimateError(null);
  };

  const handleChange = (e) => {
    const { name, value } = e.target;
    if (name === 'incident_address') {
      // Invalidate any pending in-flight reverse-geocode requests
      locationRequestIdRef.current += 1;
    }
    setFormData((prev) => {
      const updated = { ...prev, [name]: value };
      if (name === 'incident_address') {
        // If the user manually edits the incident address after GPS or geocoding,
        // mark coordinate provenance as MANUAL and clear device GPS accuracy so stale
        // GPS coordinates are not misleadingly bound to an edited address
        if (prev.location_source === 'DEVICE_GPS' || prev.location_source === 'GEOCODER') {
          updated.location_source = 'MANUAL';
          updated.gps_accuracy = null;
          updated.location_captured_at = null;
          updated.formatted_address = null;
        }
      }
      return updated;
    });
    setAiPreview(null);
    setEstimateError(null);
  };

  // Debounced address autocomplete
  useEffect(() => {
    const text = formData.incident_address ? formData.incident_address.trim() : '';
    if (text.length < 3 || formData.location_source === 'GEOCODER') {
      setSuggestions([]);
      setShowSuggestions(false);
      return;
    }

    const timer = setTimeout(async () => {
      setLoadingSuggestions(true);
      try {
        const res = await fetchAddressSuggestions(text, formData.borough);
        if (res && res.success && Array.isArray(res.data)) {
          setSuggestions(res.data);
          setShowSuggestions(true);
        } else {
          setSuggestions([]);
          setShowSuggestions(true); // Allow showing empty-state notice when query has >=3 chars
        }
      } catch {
        setSuggestions([]);
        setShowSuggestions(false);
      } finally {
        setLoadingSuggestions(false);
      }
    }, 300);

    return () => clearTimeout(timer);
  }, [formData.incident_address, formData.borough, formData.location_source]);

  // Click outside to close suggestion dropdown
  useEffect(() => {
    const handleClickOutside = (event) => {
      if (addressContainerRef.current && !addressContainerRef.current.contains(event.target)) {
        setShowSuggestions(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const handleSelectSuggestion = (sug) => {
    if (!sug) return;
    setFormData((prev) => ({
      ...prev,
      incident_address: sug.incident_address || sug.label || '',
      incident_zip: sug.incident_zip || prev.incident_zip || '',
      borough: sug.borough || prev.borough,
      latitude: sug.latitude !== null && sug.latitude !== undefined && !isNaN(Number(sug.latitude)) ? Number(sug.latitude) : null,
      longitude: sug.longitude !== null && sug.longitude !== undefined && !isNaN(Number(sug.longitude)) ? Number(sug.longitude) : null,
      location_source: 'GEOCODER',
      gps_accuracy: null
    }));
    setShowSuggestions(false);
  };

  const handleDetectLocation = () => {
    if (typeof window === 'undefined' || !navigator.geolocation) {
      setGeoNotice({
        type: 'warning',
        message: 'Geolocation is not supported by your browser.'
      });
      return;
    }
    setDetectingLocation(true);
    setGeoNotice(null);
    const reqId = ++locationRequestIdRef.current;

    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        if (reqId !== locationRequestIdRef.current) return;
        const { latitude, longitude, accuracy } = pos.coords;
        const lat = Number(latitude.toFixed(6));
        const lon = Number(longitude.toFixed(6));
        const acc = accuracy !== null && accuracy !== undefined ? Math.round(accuracy * 10) / 10 : null;
        const capturedAt = new Date(pos.timestamp || Date.now()).toISOString();

        // Pre-save genuine GPS coordinates, accuracy & capture timestamp
        setFormData((prev) => ({
          ...prev,
          latitude: lat,
          longitude: lon,
          gps_accuracy: acc,
          location_source: 'DEVICE_GPS',
          location_captured_at: capturedAt,
          formatted_address: null
        }));

        // Reverse-geocode coordinates into a readable street address
        try {
          const res = await reverseGeocodeCoordinates(lat, lon);
          if (reqId !== locationRequestIdRef.current) return;

          if (res && res.success && res.data && res.data.incident_address) {
            const resolvedAddress = res.data.incident_address;
            const resolvedFormatted = res.data.address || resolvedAddress;
            const resolvedBorough = res.data.borough;
            const resolvedZip = res.data.incident_zip;
            const isOutsideNYC = res.data.outside_service_area || !res.data.is_nyc;

            // Automatically fill the existing Incident Address / Cross Street field
            setFormData((prev) => ({
              ...prev,
              incident_address: resolvedAddress,
              formatted_address: resolvedFormatted,
              latitude: lat,
              longitude: lon,
              gps_accuracy: acc,
              location_source: 'DEVICE_GPS',
              location_captured_at: capturedAt,
              ...(resolvedZip ? { incident_zip: resolvedZip } : {}),
              ...(resolvedBorough ? { borough: resolvedBorough } : {})
            }));

            if (acc !== null && acc > 50) {
              setGeoNotice({
                type: 'warning',
                message: `Location auto-filled: "${resolvedAddress}", but GPS accuracy is poor (±${acc}m). You may retry GPS capture for better precision.`
              });
            } else if (isOutsideNYC) {
              setGeoNotice({
                type: 'warning',
                message: `Current location auto-filled: "${resolvedAddress}" (GPS ±${acc}m). Notice: This location is outside the NYC municipal service area.`
              });
            } else {
              setGeoNotice({
                type: 'success',
                message: `Current location detected: ${resolvedAddress} (GPS ±${acc}m accuracy)`
              });
            }
          } else if (res && res.data && res.data.outside_service_area) {
            setGeoNotice({
              type: 'warning',
              message: `GPS coordinates acquired (${lat}, ${lon} ±${acc}m), but position is outside NYC and street address could not be resolved. Please enter address manually.`
            });
          } else {
            setGeoNotice({
              type: 'info',
              message: `GPS coordinates acquired (±${acc}m), but street address could not be resolved. Please enter address manually.`
            });
          }
        } catch {
          if (reqId !== locationRequestIdRef.current) return;
          setGeoNotice({
            type: 'info',
            message: `GPS coordinates acquired (±${acc}m). Please enter the street address manually.`
          });
        } finally {
          if (reqId === locationRequestIdRef.current) {
            setDetectingLocation(false);
          }
        }
      },
      (err) => {
        if (reqId !== locationRequestIdRef.current) return;
        setDetectingLocation(false);
        if (err.code === 1) {
          setGeoNotice({
            type: 'warning',
            message: 'Location permission was denied. You can enter the address manually.'
          });
        } else if (err.code === 2) {
          setGeoNotice({
            type: 'warning',
            message: 'Location unavailable. You can enter the address manually.'
          });
        } else if (err.code === 3) {
          setGeoNotice({
            type: 'warning',
            message: 'Location request timed out. You can enter the address manually.'
          });
        } else {
          setGeoNotice({
            type: 'warning',
            message: 'Unable to acquire GPS signal. You can enter the address manually.'
          });
        }
      },
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 30000 }
    );
  };

  const handleClearLocation = () => {
    locationRequestIdRef.current += 1;
    setFormData((prev) => ({
      ...prev,
      latitude: null,
      longitude: null,
      gps_accuracy: null,
      location_source: 'MANUAL',
      location_captured_at: null,
      formatted_address: null
    }));
    setGeoNotice(null);
  };

  // Preview AI resolution time
  const handlePreviewEstimate = async () => {
    if (!activeCategory || !formData.problem || !formData.borough) {
      setEstimateError(t('submitComplaint.estimateMissingFields'));
      return;
    }
    setEstimating(true);
    setEstimateError(null);

    const boroughCentroids = {
      'MANHATTAN': [40.7831, -73.9712],
      'BROOKLYN': [40.6782, -73.9442],
      'QUEENS': [40.7282, -73.7949],
      'BRONX': [40.8448, -73.8648],
      'STATEN ISLAND': [40.5795, -74.1502]
    };
    const centroid = boroughCentroids[formData.borough] || [40.7831, -73.9712];
    const previewLat = formData.latitude !== null && !isNaN(Number(formData.latitude)) ? Number(formData.latitude) : centroid[0];
    const previewLon = formData.longitude !== null && !isNaN(Number(formData.longitude)) ? Number(formData.longitude) : centroid[1];

    const payload = {
      'Problem (formerly Complaint Type)': activeCategory.category,
      'Problem Detail (formerly Descriptor)': formData.problem_detail,
      'Agency': activeCategory.ml_agency,
      'Agency Name': activeCategory.ml_agency_name,
      'Borough': formData.borough,
      'Location Type': formData.location_type,
      'Incident Zip': formData.incident_zip ? formData.incident_zip.trim() : 'UNKNOWN',
      'City': formData.borough === 'MANHATTAN' ? 'NEW YORK' : formData.borough,
      'Community Board': '01 MANHATTAN',
      'Council District': 1,
      'Police Precinct': '1',
      'Open Data Channel Type': 'ONLINE',
      'Latitude': previewLat,
      'Longitude': previewLon,
      'Created Date': new Date().toISOString().replace('T', ' ').substring(0, 19)
    };

    const res = await predictResolutionTime(payload);
    if (res.success && res.data) {
      setAiPreview(res.data);
      setEstimateError(null);
    } else {
      setAiPreview(null);
      setEstimateError(res.error || t('submitComplaint.estimateUnavailable'));
    }
    setEstimating(false);
  };

  // Execute actual atomic submission (complaint + mandatory >= 2 BEFORE photos)
  const executeSubmission = async (payload) => {
    setSubmitting(true);
    setPhotoUploading(true);
    setPhotoUploadProgress(0);
    setError(null);

    const fd = new FormData();
    Object.entries(payload).forEach(([k, v]) => {
      if (v !== null && v !== undefined) {
        fd.append(k, String(v));
      }
    });
    beforePhotos.forEach((p) => {
      fd.append('photos', p.file, p.name);
    });
    fd.append(
      'photo_metadata',
      JSON.stringify(beforePhotos.map((p) => p.metadata || { capture_source: 'GALLERY_UPLOAD', is_watermarked: false }))
    );

    const res = await submitOperationalComplaintWithEvidence(fd, (pct) => {
      setPhotoUploadProgress(pct);
    });
    setPhotoUploading(false);

    if (res.success && res.data) {
      setPhotoUploadProgress(100);
      setPhotoUploadResult({
        status: 'success',
        count: res.data.uploaded_photos_count ?? beforePhotos.length,
        message: res.data.message || t('submitComplaint.successSubtitle'),
      });
      setSuccessResult(res.data);
      setShowDuplicateModal(false);
      setDuplicateCandidates([]);
      setPendingPayload(null);
      setSubmitting(false);
      return;
    } else {
      setError(res.error || t('common.unknownError'));
    }
    setSubmitting(false);
  };

  // Submit handler with pre-submission duplicate detection advisory
  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submitting) return;
    if (!activeCategory || !activeCategory.available) {
      setError(t('submitComplaint.categoryUnavailableError'));
      return;
    }
    if (!formData.incident_address.trim()) {
      setError(t('submitComplaint.validationAddress'));
      return;
    }
    if (!formData.description.trim()) {
      setError(t('submitComplaint.validationDescription'));
      return;
    }
    if (beforePhotos.length < MIN_BEFORE_PHOTOS) {
      const msg = t('submitComplaint.minPhotosError');
      setPhotoError(msg);
      setError(msg);
      return;
    }

    const payload = {
      ...formData,
      agency: activeCategory.department_code || activeCategory.ml_agency,
      agency_name: activeCategory.department_name || activeCategory.ml_agency_name,
      incident_zip: (formData.incident_zip || '').trim(),
      latitude: formData.latitude !== null ? Number(formData.latitude) : null,
      longitude: formData.longitude !== null ? Number(formData.longitude) : null,
      location_source: formData.location_source || 'MANUAL',
      gps_accuracy: formData.gps_accuracy !== null ? Number(formData.gps_accuracy) : null,
      location_captured_at: formData.location_captured_at || null,
      formatted_address: formData.formatted_address || null
    };

    setSubmitting(true);
    setError(null);

    // Run privacy-preserving advisory duplicate check
    try {
      const dupCheckRes = await checkComplaintDuplicates({
        problem: payload.problem,
        problem_detail: payload.problem_detail,
        incident_address: payload.incident_address,
        borough: payload.borough,
        incident_zip: payload.incident_zip,
        latitude: payload.latitude,
        longitude: payload.longitude,
        location_source: payload.location_source
      });

      if (dupCheckRes.success && dupCheckRes.data?.has_duplicates && dupCheckRes.data.candidates.length > 0) {
        setDuplicateCandidates(dupCheckRes.data.candidates);
        setPendingPayload(payload);
        setShowDuplicateModal(true);
        setSubmitting(false);
        return;
      }
    } catch {
      // Degrade gracefully on check failure
    }

    await executeSubmission(payload);
  };

  // Success / Photo-Upload Confirmation View
  if (successResult) {
    const photosConfirmed = !photoUploading && photoUploadResult?.status === 'success';
    return (
      <div className="max-w-2xl mx-auto space-y-6 py-6">
        <div className="bg-[#ECEAE2]/40 border border-[#DCDDD4] rounded-xl p-8 text-center space-y-4">
          <div className={`w-14 h-14 rounded-full flex items-center justify-center mx-auto ${
            photosConfirmed
              ? 'bg-[#367454]/10 text-[#367454]'
              : 'bg-[#C59A52]/15 text-[#8F6A2A]'
          }`}>
            {photoUploading ? (
              <Loader2 className="w-8 h-8 animate-spin" />
            ) : photosConfirmed ? (
              <CheckCircle2 className="w-8 h-8" />
            ) : (
              <AlertTriangle className="w-8 h-8" />
            )}
          </div>

          <h2 className="text-2xl font-serif text-[#252C29]">
            {photoUploading
              ? t('submitComplaint.uploadingPhotosTitle')
              : photosConfirmed
              ? t('submitComplaint.successTitle')
              : t('submitComplaint.photosPendingTitle')}
          </h2>

          <p className="text-sm text-[#68716A]">
            {photoUploading
              ? t('submitComplaint.uploadingPhotos')
              : photosConfirmed
              ? t('submitComplaint.successSubtitle')
              : t('submitComplaint.photosPendingSubtitle')}
          </p>

          <div className="p-4 bg-white border border-[#DCDDD4] rounded-lg inline-block text-left w-full max-w-md mx-auto space-y-2">
            <div className="flex justify-between items-center text-xs text-[#68716A] border-b border-[#ECEAE2] pb-2">
              <span>{t('submitComplaint.refCodeLabel')}</span>
              <span className="font-mono font-bold text-base text-[#254A40]">
                {successResult.reference_no}
              </span>
            </div>
            <div className="flex justify-between items-center text-xs text-[#68716A]">
              <span>{t('submitComplaint.agencyLabel')}</span>
              <span className="font-semibold text-[#252C29]">
                {activeCategory.agency} ({activeCategory.agencyName})
              </span>
            </div>
            <div className="flex justify-between items-center text-xs text-[#68716A]">
              <span>{t('submitComplaint.triageLabel')}</span>
              <span className="font-semibold text-[#252C29]">
                {successResult.suggested_priority || 'Medium'}
              </span>
            </div>
            <div className="flex justify-between items-center text-xs text-[#68716A]">
              <span>{t('submitComplaint.aiEtaLabel')}</span>
              <span className="font-semibold text-[#254A40]">
                ~{Number(successResult.predicted_duration_hours || 0).toFixed(1)} hrs ({Number(successResult.predicted_duration_days || 0).toFixed(2)} d)
              </span>
            </div>
            <div className="flex justify-between items-center text-xs text-[#68716A]">
              <span>{t('submitComplaint.modelLabel')}</span>
              <span className="font-mono text-[11px] text-[#68716A]">
                {successResult.model_version}
              </span>
            </div>
            {successResult.latitude !== null && successResult.latitude !== undefined && (
              <div className="flex justify-between items-center text-xs text-[#68716A]">
                <span>{t('submitComplaint.coordsLabel')}</span>
                <span className="font-mono text-[11px] text-[#252C29]">
                  {Number(successResult.latitude).toFixed(4)}, {Number(successResult.longitude).toFixed(4)} ({successResult.location_source || 'VERIFIED'})
                </span>
              </div>
            )}
          </div>

          {beforePhotos.length > 0 && (
            <div className="max-w-md mx-auto text-left">
              {photoUploading && (
                <div className="p-3 bg-white border border-[#DCDDD4] rounded-lg space-y-2 text-xs">
                  <div className="flex items-center justify-between text-[#254A40] font-medium">
                    <span className="flex items-center gap-1.5">
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      {t('submitComplaint.uploadingPhotos')}
                    </span>
                    <span className="font-mono">{photoUploadProgress}%</span>
                  </div>
                  <div className="w-full h-1.5 bg-[#ECEAE2] rounded-full overflow-hidden">
                    <div
                      className="h-full bg-[#254A40] transition-all duration-200"
                      style={{ width: `${photoUploadProgress}%` }}
                    />
                  </div>
                </div>
              )}
              {!photoUploading && photoUploadResult?.status === 'success' && (
                <div className="p-3 bg-[#367454]/10 border border-[#367454]/30 rounded-lg text-xs text-[#367454] flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>{t('submitComplaint.photosAttachedSuccess', { count: photoUploadResult.count, ref: successResult.reference_no })}</span>
                </div>
              )}
              {!photoUploading && photoUploadResult?.status === 'error' && (
                <div className="p-3 bg-[#B4483E]/10 border border-[#B4483E]/30 rounded-lg text-xs text-[#B4483E] space-y-2">
                  <div className="font-semibold">{t('submitComplaint.photosUploadFailed')}</div>
                  <p>{photoUploadResult.message}</p>
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    onClick={() => uploadBeforePhotosForRef(successResult.reference_no)}
                  >
                    <RefreshCw className="w-3 h-3 mr-1" /> {t('submitComplaint.retryPhotoUpload')}
                  </Button>
                </div>
              )}
            </div>
          )}

          <div className="flex flex-col sm:flex-row justify-center gap-3 pt-2">
            <Button
              variant="primary"
              onClick={() => onNavigate && onNavigate('track', successResult.reference_no)}
            >
              {t('submitComplaint.trackLiveBtn')} <ArrowRight className="w-4 h-4 ml-1 inline" />
            </Button>
            <Button
              variant="outline"
              onClick={() => onNavigate && onNavigate('citizen_dashboard')}
            >
              {t('submitComplaint.viewMyComplaintsBtn')}
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      {/* Header */}
      <div className="pb-2 border-b border-[#DCDDD4]">
        <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#68716A]">
          <ShieldCheck className="w-4 h-4 text-[#254A40]" />
          <span>{t('submitComplaint.headerTag')}</span>
        </div>
        <h1 className="text-2xl sm:text-3xl font-serif font-normal text-[#252C29] mt-0.5">
          {t('submitComplaint.pageTitle')}
        </h1>
        <p className="text-xs sm:text-sm text-[#68716A] mt-1">
          {t('submitComplaint.pageSubtitle')}
        </p>
      </div>

      {error && (
        <Notice variant="danger" title="Submission Error">
          {error}
        </Notice>
      )}

      <form onSubmit={handleSubmit} className="space-y-6">
        {/* Step 1: Issue Classification */}
        <Card
          title={t('submitComplaint.step1Title')}
          subtitle={t('submitComplaint.step1Subtitle')}
        >
          {categoriesLoading ? (
            <div className="py-6 flex items-center justify-center gap-2 text-xs text-[#68716A]">
              <Loader2 className="w-4 h-4 animate-spin text-[#254A40]" />
              <span>{t('submitComplaint.loadingCategories')}</span>
            </div>
          ) : categoriesError ? (
            <div className="p-3.5 bg-[#B4483E]/10 border border-[#B4483E]/30 rounded-md flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-[#B4483E]">
              <div className="flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{categoriesError}</span>
              </div>
              <Button type="button" variant="outline" size="sm" onClick={loadCategories}>
                <RefreshCw className="w-3.5 h-3.5 mr-1" />
                {t('submitComplaint.retryCategoriesBtn')}
              </Button>
            </div>
          ) : availableCategories.length === 0 ? (
            <div className="p-4 bg-[#C59A52]/10 border border-[#C59A52]/30 rounded-md text-xs text-[#8F6A2A] flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{t('submitComplaint.noCategoriesAvailable')}</span>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-[#252C29] mb-1">
                    {t('submitComplaint.categoryLabel')} <span className="text-[#B4483E]">*</span>
                  </label>
                  <select
                    name="problem"
                    value={formData.problem}
                    onChange={handleCategoryChange}
                    className="w-full text-sm px-3 py-2 bg-white border border-[#DCDDD4] rounded-md focus:border-[#254A40] focus:ring-1 focus:ring-[#254A40] text-[#252C29]"
                    required
                  >
                    {categories.map((c) => (
                      <option key={c.category} value={c.category} disabled={!c.available}>
                        {tCategory(c.category)}{' '}
                        {c.available
                          ? `(${c.department_code})`
                          : `— ${t('submitComplaint.categoryUnavailableTag')}`}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#252C29] mb-1">
                    {t('submitComplaint.detailLabel')} <span className="text-[#B4483E]">*</span>
                  </label>
                  <select
                    name="problem_detail"
                    value={formData.problem_detail}
                    onChange={handleChange}
                    disabled={!activeCategory}
                    className="w-full text-sm px-3 py-2 bg-white border border-[#DCDDD4] rounded-md focus:border-[#254A40] focus:ring-1 focus:ring-[#254A40] text-[#252C29]"
                  >
                    {(activeCategory?.details || []).map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {activeCategory && (
                <div className="mt-3 p-3 bg-[#ECEAE2]/40 rounded border border-[#DCDDD4] text-xs flex justify-between items-center text-[#68716A]">
                  <span>
                    {t('submitComplaint.responsibleAgency')}:{' '}
                    <strong className="text-[#252C29]">
                      {activeCategory.department_name} ({activeCategory.department_code})
                    </strong>
                  </span>
                  <span className="text-[11px] text-[#254A40] font-medium">
                    {t('submitComplaint.autoRoutedLabel')}
                  </span>
                </div>
              )}
            </>
          )}
        </Card>

        {/* Step 2: Location */}
        <Card
          title={t('submitComplaint.step2Title')}
          subtitle={t('submitComplaint.step2Subtitle')}
        >
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold text-[#252C29] mb-1">
                Borough <span className="text-[#B4483E]">*</span>
              </label>
              <select
                name="borough"
                value={formData.borough}
                onChange={handleChange}
                className="w-full text-sm px-3 py-2 bg-white border border-[#DCDDD4] rounded-md focus:border-[#254A40] focus:ring-1 focus:ring-[#254A40] text-[#252C29]"
              >
                {BOROUGHS.map((b) => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-2 relative" ref={addressContainerRef}>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-xs font-semibold text-[#252C29]">
                  Incident Address / Cross Street <span className="text-[#B4483E]">*</span>
                </label>
                {loadingSuggestions && (
                  <span className="text-[11px] text-[#68716A] flex items-center gap-1">
                    <Loader2 className="w-3 h-3 animate-spin text-[#254A40]" /> Searching NYC addresses...
                  </span>
                )}
              </div>
              <input
                type="text"
                name="incident_address"
                value={formData.incident_address}
                onChange={handleChange}
                onFocus={() => { if (suggestions.length > 0) setShowSuggestions(true); }}
                placeholder="Type address, e.g. 350 5th Ave or 450 7th Ave..."
                className="w-full text-sm px-3 py-2 bg-white border border-[#DCDDD4] rounded-md focus:border-[#254A40] focus:ring-1 focus:ring-[#254A40] text-[#252C29]"
                required
                autoComplete="off"
              />

              {/* Autocomplete Dropdown */}
              {showSuggestions && suggestions.length > 0 && (
                <ul className="absolute left-0 right-0 top-full mt-1 bg-white border border-[#DCDDD4] rounded-md shadow-xl z-50 max-h-56 overflow-y-auto divide-y divide-[#ECEAE2]">
                  {suggestions.map((sug, idx) => (
                    <li
                      key={idx}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        handleSelectSuggestion(sug);
                      }}
                      className="p-2.5 hover:bg-[#F5F3ED] cursor-pointer text-xs flex items-start gap-2 transition-colors"
                    >
                      <MapPin className="w-4 h-4 text-[#254A40] shrink-0 mt-0.5" />
                      <div className="flex-1 truncate">
                        <div className="font-semibold text-[#252C29] truncate">{sug.label}</div>
                        <div className="text-[11px] text-[#68716A]">
                          {sug.borough} {sug.incident_zip ? `• ZIP ${sug.incident_zip}` : ''}
                          {sug.latitude !== null && sug.latitude !== undefined && !isNaN(Number(sug.latitude))
                            ? ` • Coordinates: ${Number(sug.latitude).toFixed(4)}, ${Number(sug.longitude).toFixed(4)}`
                            : ''}
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              )}

              {showSuggestions && suggestions.length === 0 && !loadingSuggestions && formData.incident_address.trim().length >= 3 && (
                <div className="absolute left-0 right-0 top-full mt-1 bg-white border border-[#DCDDD4] rounded-md shadow-lg z-50 p-3 text-xs text-[#68716A]">
                  No matching NYC address found. You can enter your address manually.
                </div>
              )}
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#252C29] mb-1">
                ZIP Code <span className="text-[11px] font-normal text-[#68716A]">(Optional)</span>
              </label>
              <input
                type="text"
                name="incident_zip"
                value={formData.incident_zip}
                onChange={handleChange}
                placeholder="Optional, e.g. 10001"
                className="w-full text-sm px-3 py-2 bg-white border border-[#DCDDD4] rounded-md focus:border-[#254A40] focus:ring-1 focus:ring-[#254A40] text-[#252C29]"
              />
            </div>

            <div className="md:col-span-2">
              <label className="block text-xs font-semibold text-[#252C29] mb-1">
                Location Type
              </label>
              <select
                name="location_type"
                value={formData.location_type}
                onChange={handleChange}
                className="w-full text-sm px-3 py-2 bg-white border border-[#DCDDD4] rounded-md focus:border-[#254A40] focus:ring-1 focus:ring-[#254A40] text-[#252C29]"
              >
                <option value="Street/Sidewalk">Street / Sidewalk</option>
                <option value="Residential Building/House">Residential Building</option>
                <option value="Commercial">Store / Commercial Property</option>
                <option value="Park/Playground">Park / Playground</option>
                <option value="Highway">Highway / Expressway</option>
              </select>
            </div>

            {/* Geolocation feedback & manual clear */}
            {formData.latitude !== null && formData.longitude !== null ? (
              <div className="md:col-span-3 p-2.5 bg-[#367454]/10 border border-[#367454]/30 rounded-md flex items-center justify-between text-xs">
                <div className="flex items-center gap-2 text-[#367454]">
                  <MapPin className="w-4 h-4 shrink-0" />
                  <span>
                    <strong>Location Coordinates Attached:</strong> {formData.latitude.toFixed(4)}, {formData.longitude.toFixed(4)}
                    <span className="ml-1 text-[11px] text-[#68716A]">
                      ({formData.location_source === 'DEVICE_GPS' ? 'Device GPS' : 'Geocoded Address'}
                      {formData.gps_accuracy ? ` ±${formData.gps_accuracy}m accuracy` : ''})
                    </span>
                  </span>
                </div>
                <button
                  type="button"
                  onClick={handleClearLocation}
                  className="text-[11px] text-[#B4483E] hover:underline flex items-center gap-0.5 cursor-pointer font-medium"
                >
                  <X className="w-3.5 h-3.5" /> Remove GPS
                </button>
              </div>
            ) : (
              <div className="md:col-span-3 p-2.5 bg-[#ECEAE2]/60 border border-[#DCDDD4] rounded-md flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs text-[#68716A]">
                <div className="flex items-center gap-1.5">
                  <MapPin className="w-3.5 h-3.5 text-[#68716A] shrink-0" />
                  <span>Exact GPS coordinates unattached. You may submit without GPS or attach your device position.</span>
                </div>
                <button
                  type="button"
                  onClick={handleDetectLocation}
                  disabled={detectingLocation}
                  className="text-xs text-[#254A40] font-semibold hover:underline flex items-center gap-1 cursor-pointer shrink-0"
                >
                  {detectingLocation ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" /> Detecting location...
                    </>
                  ) : (
                    <>
                      <Crosshair className="w-3.5 h-3.5 text-[#254A40]" /> Detect My Location
                    </>
                  )}
                </button>
              </div>
            )}

            {geoNotice && (
              <div className={`md:col-span-3 text-xs rounded p-2.5 flex items-center justify-between transition-all ${
                (typeof geoNotice === 'object' && geoNotice.type === 'success')
                  ? 'bg-[#367454]/10 border border-[#367454]/30 text-[#367454]'
                  : (typeof geoNotice === 'object' && geoNotice.type === 'warning')
                  ? 'bg-[#B4483E]/10 border border-[#B4483E]/30 text-[#B4483E]'
                  : 'bg-[#C59A52]/10 border border-[#C59A52]/30 text-[#8F6A2A]'
              }`}>
                <div className="flex items-center gap-2">
                  {typeof geoNotice === 'object' && geoNotice.type === 'success' && <CheckCircle2 className="w-4 h-4 shrink-0 text-[#367454]" />}
                  <span>{typeof geoNotice === 'object' ? geoNotice.message : geoNotice}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setGeoNotice(null)}
                  className="p-0.5 hover:opacity-75 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>
        </Card>

        {/* Step 3: Description & AI Estimate Preview */}
        <Card
          title={t('submitComplaint.step3Title')}
          subtitle={t('submitComplaint.step3Subtitle')}
        >
          <div className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-[#252C29] mb-1">
                {t('submitComplaint.descriptionLabel')} <span className="text-[#B4483E]">*</span>
              </label>
              <VoiceInput
                name="description"
                value={formData.description}
                onChange={handleChange}
                rows={3}
                placeholder={t('submitComplaint.descriptionPlaceholder')}
                required
                ariaLabel={t('submitComplaint.descriptionLabel')}
              />
            </div>

            {/* AI Estimation Box */}
            <div className="p-4 bg-[#ECEAE2]/40 border border-[#DCDDD4] rounded-lg">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-[#254A40]">
                    <Clock className="w-4 h-4 text-[#C59A52]" />
                    <span>{t('submitComplaint.aiTitle')}</span>
                  </div>
                  <p className="text-xs text-[#68716A] mt-0.5">
                    {t('submitComplaint.aiSubtitle')}
                  </p>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handlePreviewEstimate}
                  disabled={estimating}
                >
                  {estimating && <Loader2 className="w-3.5 h-3.5 animate-spin mr-1.5 inline" />}
                  {estimating ? t('submitComplaint.calculatingEstimate') : t('submitComplaint.previewEstimateBtn')}
                </Button>
              </div>

              {estimateError && (
                <div className="mt-3 pt-3 border-t border-[#DCDDD4] flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-[#B4483E]">
                  <div className="flex items-start gap-1.5">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{estimateError}</span>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handlePreviewEstimate}
                    disabled={estimating}
                    className="self-start sm:self-auto shrink-0"
                  >
                    <RefreshCw className="w-3 h-3 mr-1 inline" />
                    {t('submitComplaint.retryEstimateBtn')}
                  </Button>
                </div>
              )}

              {aiPreview && (
                <div className="mt-3 pt-3 border-t border-[#DCDDD4] space-y-1.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="text-[#68716A]">{t('submitComplaint.estimatedClosure')} </span>
                      <strong className="text-[#254A40] text-sm font-serif">
                        {aiPreview.display_duration}
                      </strong>
                      <span className="text-[#68716A] ml-1">
                        (~{aiPreview.predicted_resolution_days} {t('submitComplaint.daysUnit')})
                      </span>
                    </div>
                    <span className="text-[11px] bg-[#367454]/10 text-[#367454] px-2 py-0.5 rounded font-mono">
                      {t('nav.model')}: {aiPreview.model}
                    </span>
                  </div>
                  <p className="text-[11px] text-[#68716A]">
                    {t('submitComplaint.estimateNote')}
                  </p>
                </div>
              )}
            </div>
          </div>
        </Card>

        {/* Step 4: Upload Problem Photos (Mandatory Minimum 2 Citizen BEFORE Evidence) */}
        <Card
          title={t('submitComplaint.step4Title')}
          subtitle={t('submitComplaint.step4Subtitle')}
        >
          <div className="space-y-3">
            <div className="p-2.5 rounded-md bg-[#C59A52]/10 border border-[#C59A52]/30 text-xs text-[#252C29]">
              {t('submitComplaint.mandatoryPhotosNotice')} <span className="text-[#B4483E] font-bold">*</span>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-[#252C29] flex items-center gap-1.5">
                <Camera className="w-4 h-4 text-[#254A40]" />
                {t('submitComplaint.addPhotosTitle')}
              </span>
              {(() => {
                const statusInfo = getPhotoCounterStatus(beforePhotos.length);
                return (
                  <span className={`font-mono font-semibold ${statusInfo.tone}`}>
                    {statusInfo.label} — {statusInfo.text}
                  </span>
                );
              })()}
            </div>

            {photoError && (
              <div className="p-2.5 bg-[#B4483E]/10 border border-[#B4483E]/30 rounded text-xs text-[#B4483E] flex items-center justify-between gap-2">
                <span>{photoError}</span>
                <button
                  type="button"
                  onClick={() => setPhotoError(null)}
                  className="hover:opacity-75 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {beforePhotos.length > 0 && (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-2.5">
                {beforePhotos.map((item, idx) => (
                  <div key={idx} className="relative group border border-[#DCDDD4] rounded-lg overflow-hidden bg-black/5">
                    <img
                      src={item.previewUrl}
                      alt={item.name}
                      className="w-full h-24 object-cover"
                    />
                    <div className="p-1.5 bg-white text-[10px] border-t border-[#DCDDD4] space-y-0.5">
                      <span className="truncate block font-medium text-[#252C29]" title={item.name}>{item.name}</span>
                      <span className="text-[#68716A] block">{item.size}</span>
                      <span className={`inline-block px-1 py-0.2 rounded text-[9px] font-semibold ${
                        item.metadata?.capture_source === 'DEVICE_CAMERA'
                          ? 'bg-[#367454]/10 text-[#367454]'
                          : 'bg-[#ECEAE2] text-[#68716A]'
                      }`}>
                        {item.metadata?.capture_source === 'DEVICE_CAMERA' ? t('camera.deviceCameraBadge') : t('camera.galleryBadge')}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRemoveBeforePhoto(idx)}
                      className="absolute top-1 right-1 bg-black/65 hover:bg-[#B4483E] text-white p-1 rounded-full cursor-pointer transition-colors"
                      title="Remove photo"
                      aria-label={`Remove ${item.name}`}
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            {beforePhotos.length < MAX_BEFORE_PHOTOS && (
              <div className="space-y-2.5">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <Button
                    type="button"
                    size="md"
                    variant="outline"
                    onClick={() => photoInputRef.current?.click()}
                    className="w-full"
                  >
                    <Upload className="w-4 h-4 mr-1.5" />
                    {t('camera.uploadFromGallery')}
                  </Button>
                  <Button
                    type="button"
                    size="md"
                    variant="primary"
                    onClick={() => setShowCameraModal(true)}
                    className="w-full"
                  >
                    <Camera className="w-4 h-4 mr-1.5" />
                    {t('camera.captureUsingCamera')}
                  </Button>
                </div>
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragActive(true);
                  }}
                  onDragLeave={() => setDragActive(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragActive(false);
                    processSelectedFiles(e.dataTransfer.files);
                  }}
                  onClick={() => photoInputRef.current?.click()}
                  className={`border-2 border-dashed rounded-lg p-5 flex flex-col items-center justify-center cursor-pointer transition-colors ${
                    dragActive
                    ? 'border-[#254A40] bg-[#254A40]/5'
                    : 'border-[#DCDDD4] hover:border-[#254A40] bg-[#F5F3ED]/60'
                }`}
              >
                <Upload className="w-5 h-5 text-[#254A40] mb-1.5" />
                <span className="text-xs font-medium text-[#254A40]">
                  {t('submitComplaint.dropzoneTitle')}
                </span>
                <span className="text-[11px] text-[#68716A] mt-0.5">
                  {t('submitComplaint.dropzoneHint', { max: MAX_BEFORE_PHOTOS })}
                </span>
                  <input
                    ref={photoInputRef}
                    type="file"
                    multiple
                    accept="image/jpeg,image/png,image/webp"
                    onChange={(e) => {
                      processSelectedFiles(e.target.files);
                      e.target.value = '';
                    }}
                    className="hidden"
                  />
                </div>
              </div>
            )}
          </div>
        </Card>

        <CameraCaptureModal
          isOpen={showCameraModal}
          onClose={() => setShowCameraModal(false)}
          onConfirmPhoto={handleCameraConfirm}
          stageLabel="BEFORE"
          existingGps={formData.latitude != null ? { latitude: formData.latitude, longitude: formData.longitude, accuracy: formData.gps_accuracy } : null}
        />

        {/* Sticky Mobile Submit Action Bar */}
        <div className="sticky bottom-0 z-20 bg-[var(--sheet)] border-t border-[var(--rule)] p-3 -mx-4 sm:mx-0 sm:static sm:bg-transparent sm:border-0 sm:p-0 flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-2">
          <span className="text-xs text-[var(--ink-2)]">
            {t('submitComplaint.submittingAs')} <strong className="text-[var(--ink)]">{user?.full_name || 'Citizen User'}</strong> ({user?.email})
          </span>
          <Button
            type="submit"
            variant="primary"
            size="lg"
            disabled={submitting || beforePhotos.length < MIN_BEFORE_PHOTOS}
            title={beforePhotos.length < MIN_BEFORE_PHOTOS ? t('submitComplaint.minPhotosError') : undefined}
            className="w-full sm:w-auto"
          >
            {submitting ? t('submitComplaint.submittingBtn') : (
              <span className="flex items-center gap-2">
                <Send className="w-4 h-4" />
                {t('submitComplaint.submitBtn')}
              </span>
            )}
          </Button>
        </div>
      </form>

      {/* Phase 2: Duplicate Advisory Modal */}
      {showDuplicateModal && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-[#FAF9F5] border border-[#DCDDD4] rounded-xl shadow-xl max-w-lg w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-start justify-between">
              <div className="flex items-center gap-2">
                <div className="w-9 h-9 rounded-full bg-[#E5A83B]/15 text-[#A26D14] flex items-center justify-center shrink-0">
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-serif text-lg text-[#252C29]">
                    Similar Active Report Detected
                  </h3>
                  <p className="text-xs text-[#68716A]">
                    {duplicateCandidates.length === 1 ? '1 existing service request matches' : `${duplicateCandidates.length} existing service requests match`} this location and category.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowDuplicateModal(false)}
                className="text-[#68716A] hover:text-[#252C29] p-1 cursor-pointer"
                aria-label="Close"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3">
              {duplicateCandidates.slice(0, 3).map((cand) => (
                <div key={cand.reference_no} className="p-3.5 bg-white border border-[#DCDDD4] rounded-lg text-xs space-y-1.5">
                  <div className="flex justify-between items-center">
                    <span className="font-mono font-bold text-[#254A40]">{cand.reference_no}</span>
                    <span className="px-2 py-0.5 rounded text-[11px] font-medium bg-[#367454]/10 text-[#367454]">
                      {cand.status}
                    </span>
                  </div>
                  <div className="text-[#252C29] font-medium">
                    {cand.problem} — <span className="text-[#68716A] font-normal">{cand.problem_detail}</span>
                  </div>
                  <div className="text-[#68716A] flex items-center gap-1">
                    <MapPin className="w-3.5 h-3.5 text-[#68716A] shrink-0" />
                    <span>{cand.incident_address} {cand.distance_meters ? `(~${cand.distance_meters}m away)` : ''}</span>
                  </div>
                  <div className="flex justify-between items-center text-[11px] text-[#68716A] pt-1 border-t border-[#ECEAE2]">
                    <span>Reported: {cand.created_at}</span>
                    <span>{cand.has_assigned_staff ? 'Field team assigned' : 'Awaiting dispatch'}</span>
                  </div>
                  <div className="pt-1">
                    <Button
                      size="sm"
                      variant="outline"
                      className="w-full text-xs"
                      onClick={() => {
                        setShowDuplicateModal(false);
                        onNavigate && onNavigate('track', cand.reference_no);
                      }}
                    >
                      Track Existing Complaint ({cand.reference_no})
                    </Button>
                  </div>
                </div>
              ))}
            </div>

            <div className="pt-2 border-t border-[#DCDDD4] flex flex-col sm:flex-row items-center justify-end gap-2">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setShowDuplicateModal(false)}
              >
                Cancel
              </Button>
              <Button
                variant="primary"
                size="sm"
                loading={submitting}
                onClick={() => {
                  if (pendingPayload) {
                    executeSubmission(pendingPayload);
                  }
                }}
              >
                Report Separate Issue
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
