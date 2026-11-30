import axios from 'axios';

// Default to configured base URL, or fall back to local FastAPI server
const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || 'http://127.0.0.1:8000';

export const apiClient = axios.create({
  baseURL: API_BASE_URL,
  timeout: 15000,
  headers: {
    'Content-Type': 'application/json',
    'Accept': 'application/json',
  },
});

// Attach bearer token if present in localStorage
apiClient.interceptors.request.use((config) => {
  const token = localStorage.getItem('civic_auth_token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

/**
 * Health check endpoint: GET /health
 * Returns status, model_loaded, pipeline_includes_preprocessing, model_version
 */
export async function fetchHealth() {
  try {
    const response = await apiClient.get('/health');
    return {
      success: true,
      data: response.data,
    };
  } catch (error) {
    return {
      success: false,
      error: formatApiError(error),
      status: error.response?.status || 0,
    };
  }
}

/**
 * Root metadata endpoint: GET /
 */
export async function fetchApiInfo() {
  try {
    const response = await apiClient.get('/');
    return {
      success: true,
      data: response.data,
    };
  } catch (error) {
    return {
      success: false,
      error: formatApiError(error),
    };
  }
}

/**
 * Predict resolution time: POST /predict
 * @param {Object} complaint - Complaint dictionary matching exact model feature keys
 */
export async function predictResolutionTime(complaint) {
  try {
    const response = await apiClient.post('/predict', { complaint });
    return {
      success: true,
      data: response.data,
    };
  } catch (error) {
    return {
      success: false,
      error: formatApiError(error),
      status: error.response?.status || 500,
      validationDetails: error.response?.data?.detail,
    };
  }
}

/**
 * Historical dataset accessibility check: GET /api/historical/status
 */
export async function fetchHistoricalStatus() {
  try {
    const response = await apiClient.get('/api/historical/status');
    return {
      success: true,
      data: response.data,
    };
  } catch (error) {
    return {
      success: false,
      error: formatApiError(error),
      status: error.response?.status || 500,
    };
  }
}

/**
 * Paginated historical complaints: GET /api/historical/complaints
 */
export async function fetchHistoricalComplaints(params = {}) {
  try {
    const response = await apiClient.get('/api/historical/complaints', { params });
    return {
      success: true,
      data: response.data,
    };
  } catch (error) {
    return {
      success: false,
      error: formatApiError(error),
      status: error.response?.status || 500,
    };
  }
}

/**
 * Single historical complaint point-lookup: GET /api/historical/complaints/{unique_key}
 */
export async function fetchHistoricalComplaintDetail(uniqueKey, scanLimit) {
  try {
    const params = scanLimit ? { scan_limit: scanLimit } : {};
    const response = await apiClient.get(`/api/historical/complaints/${encodeURIComponent(uniqueKey)}`, { params });
    return {
      success: true,
      data: response.data,
    };
  } catch (error) {
    return {
      success: false,
      error: formatApiError(error),
      status: error.response?.status || 500,
    };
  }
}

/**
 * Historical analytics summary: GET /api/historical/analytics/summary
 */
export async function fetchHistoricalSummary(forceRefresh = false, scanLimit) {
  try {
    const params = {};
    if (forceRefresh) params.force_refresh = true;
    if (scanLimit) params.scan_limit = scanLimit;
    const response = await apiClient.get('/api/historical/analytics/summary', { params });
    return {
      success: true,
      data: response.data,
    };
  } catch (error) {
    return {
      success: false,
      error: formatApiError(error),
      status: error.response?.status || 500,
    };
  }
}

/**
 * Historical chart distributions: GET /api/historical/analytics/distributions
 */
export async function fetchHistoricalDistributions(forceRefresh = false, scanLimit) {
  try {
    const params = {};
    if (forceRefresh) params.force_refresh = true;
    if (scanLimit) params.scan_limit = scanLimit;
    const response = await apiClient.get('/api/historical/analytics/distributions', { params });
    return {
      success: true,
      data: response.data,
    };
  } catch (error) {
    return {
      success: false,
      error: formatApiError(error),
      status: error.response?.status || 500,
    };
  }
}

/**
 * Dynamic filter options: GET /api/historical/filters
 */
export async function fetchHistoricalFilters(scanLimit) {
  try {
    const params = scanLimit ? { scan_limit: scanLimit } : {};
    const response = await apiClient.get('/api/historical/filters', { params });
    return {
      success: true,
      data: response.data,
    };
  } catch (error) {
    return {
      success: false,
      error: formatApiError(error),
      status: error.response?.status || 500,
    };
  }
}

/**
 * Format Axios errors into clean, user-facing error strings
 */
function formatApiError(error) {
  if (error.response) {
    const detail = error.response.data?.detail;
    if (typeof detail === 'string') {
      return detail;
    }
    if (detail && typeof detail === 'object') {
      if (detail.message) {
        const missing = detail.missing_features ? ` (Missing: ${detail.missing_features.join(', ')})` : '';
        return `${detail.message}${missing}`;
      }
      return JSON.stringify(detail);
    }
    return `Server responded with status ${error.response.status}`;
  } else if (error.request) {
    return 'The backend service is unavailable. Check that the FastAPI server is running on port 8000.';
  } else {
    return error.message || 'An unexpected request error occurred.';
  }
}

/**
 * --------------------------------------------------
 * OPERATIONAL APPLICATION API CLIENT FUNCTIONS
 * --------------------------------------------------
 */

export async function loginUser(email, password, rememberMe = true) {
  try {
    const res = await apiClient.post('/api/operations/auth/login', {
      email,
      password,
      remember_me: rememberMe,
    });
    if (res.data?.token) {
      localStorage.setItem('civic_auth_token', res.data.token);
    }
    return { success: true, data: res.data };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

export async function changeOwnPassword(currentPassword, newPassword) {
  try {
    const res = await apiClient.post('/api/operations/auth/change-password', {
      current_password: currentPassword,
      new_password: newPassword,
    });
    if (res.data?.token) {
      localStorage.setItem('civic_auth_token', res.data.token);
    }
    return { success: true, data: res.data };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

export async function registerUser(userData) {
  try {
    const res = await apiClient.post('/api/operations/auth/register', userData);
    if (res.data?.token) {
      localStorage.setItem('civic_auth_token', res.data.token);
    }
    return { success: true, data: res.data };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

export async function fetchCurrentUser() {
  try {
    const res = await apiClient.get('/api/operations/auth/me');
    return { success: true, data: res.data?.user };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

export async function fetchDepartments(options = {}) {
  try {
    const params = {};
    if (options.activeOnly) params.active_only = true;
    if (options.status && options.status !== 'ALL') params.status = options.status;
    if (options.search && options.search.trim()) params.search = options.search.trim();
    const res = await apiClient.get('/api/operations/departments', { params });
    return { success: true, data: res.data?.departments || [] };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

export async function fetchDepartmentDetail(departmentId) {
  try {
    const res = await apiClient.get(`/api/operations/admin/departments/${departmentId}`);
    return { success: true, data: res.data };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

export async function createDepartment(payload) {
  try {
    const res = await apiClient.post('/api/operations/admin/departments', payload);
    return { success: true, data: res.data };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

export async function updateDepartment(departmentId, payload) {
  try {
    const res = await apiClient.put(`/api/operations/admin/departments/${departmentId}`, payload);
    return { success: true, data: res.data };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

export async function updateDepartmentStatus(departmentId, status) {
  try {
    const res = await apiClient.patch(`/api/operations/admin/departments/${departmentId}/status`, { status });
    return { success: true, data: res.data };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

export async function fetchAdminWorkers(department) {
  try {
    const params = department && department !== 'ALL' ? { department } : {};
    const res = await apiClient.get('/api/operations/admin/workers', { params });
    return { success: true, data: res.data };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

export async function assignWorkerDepartment(workerId, departmentCode) {
  try {
    const res = await apiClient.post(`/api/operations/admin/workers/${workerId}/department`, {
      department_code: departmentCode,
    });
    return { success: true, data: res.data };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

export async function fetchCategoryMappings() {
  try {
    const res = await apiClient.get('/api/operations/categories/mappings');
    return { success: true, data: res.data?.mappings || [] };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

export async function fetchAvailableCategories() {
  try {
    const res = await apiClient.get('/api/operations/categories/available');
    return { success: true, data: res.data?.categories || [], availableCount: res.data?.available_count ?? 0 };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

export async function fetchAdminOverview() {
  try {
    const res = await apiClient.get('/api/operations/admin/overview');
    return { success: true, data: res.data };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

export async function fetchAdminCitizens(options = {}) {
  try {
    const params = {};
    if (options.search && options.search.trim()) params.search = options.search.trim();
    if (options.status && options.status !== 'ALL') params.status = options.status;
    const res = await apiClient.get('/api/operations/admin/citizens', { params });
    return { success: true, data: res.data?.citizens || [] };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

export async function fetchAdminCitizenDetail(citizenId) {
  try {
    const res = await apiClient.get(`/api/operations/admin/citizens/${citizenId}`);
    return { success: true, data: res.data };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

export async function updateCitizenStatus(citizenId, isActive) {
  try {
    const res = await apiClient.patch(`/api/operations/admin/citizens/${citizenId}/status`, { is_active: isActive });
    return { success: true, data: res.data };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

export async function resetCitizenPassword(citizenId) {
  try {
    const res = await apiClient.post(`/api/operations/admin/citizens/${citizenId}/reset-password`);
    return { success: true, data: res.data };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

export async function createStaffWorker(payload) {
  try {
    const res = await apiClient.post('/api/operations/admin/workers', payload);
    return { success: true, data: res.data };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

export async function updateStaffWorker(workerId, payload) {
  try {
    const res = await apiClient.put(`/api/operations/admin/workers/${workerId}`, payload);
    return { success: true, data: res.data };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

export async function updateStaffWorkerStatus(workerId, isActive) {
  try {
    const res = await apiClient.patch(`/api/operations/admin/workers/${workerId}/status`, { is_active: isActive });
    return { success: true, data: res.data };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

export async function resetStaffWorkerPassword(workerId) {
  try {
    const res = await apiClient.post(`/api/operations/admin/workers/${workerId}/reset-password`);
    return { success: true, data: res.data };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

export async function fetchAdminAccount() {
  try {
    const res = await apiClient.get('/api/operations/admin/account');
    return { success: true, data: res.data };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

export async function updateAdminEmail(currentPassword, newEmail) {
  try {
    const res = await apiClient.put('/api/operations/admin/account/email', {
      current_password: currentPassword,
      new_email: newEmail,
    });
    if (res.data?.token) {
      localStorage.setItem('civic_auth_token', res.data.token);
    }
    return { success: true, data: res.data };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

export async function updateAdminPassword(currentPassword, newPassword) {
  try {
    const res = await apiClient.put('/api/operations/admin/account/password', {
      current_password: currentPassword,
      new_password: newPassword,
    });
    if (res.data?.token) {
      localStorage.setItem('civic_auth_token', res.data.token);
    }
    return { success: true, data: res.data };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

export async function adminLogoutAllSessions() {
  try {
    const res = await apiClient.post('/api/operations/admin/account/logout-all');
    return { success: true, data: res.data };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

export async function updateCategoryMapping(categoryName, departmentCode) {
  try {
    const res = await apiClient.put('/api/operations/admin/categories/mappings', {
      category_name: categoryName,
      department_code: departmentCode || null,
    });
    return { success: true, data: res.data };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

export async function fetchStaffList(department) {
  try {
    const params = department && department !== 'ALL' ? { department } : {};
    const res = await apiClient.get('/api/operations/staff-list', { params });
    return { success: true, data: res.data?.staff || [] };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

export async function fetchAddressSuggestions(query, borough) {
  try {
    const params = { query };
    if (borough && borough !== 'ALL') params.borough = borough;
    const res = await apiClient.get('/api/operations/geocoding/autocomplete', { params });
    return { success: true, data: res.data?.suggestions || [] };
  } catch (error) {
    return { success: false, error: formatApiError(error), data: [] };
  }
}

export async function reverseGeocodeCoordinates(latitude, longitude) {
  try {
    const params = { lat: latitude, lon: longitude };
    const res = await apiClient.get('/api/operations/geocoding/reverse', { params });
    return { success: res.data?.success ?? false, data: res.data };
  } catch (error) {
    return { success: false, error: formatApiError(error), data: null };
  }
}

export async function submitOperationalComplaint(complaintData) {
  try {
    const res = await apiClient.post('/api/operations/complaints', complaintData);
    return { success: true, data: res.data };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

export async function fetchOperationalComplaints(params = {}) {
  try {
    const res = await apiClient.get('/api/operations/complaints', { params });
    return { success: true, data: res.data };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

export async function fetchOperationalComplaintDetail(referenceNo) {
  try {
    const res = await apiClient.get(`/api/operations/complaints/${referenceNo}`);
    return { success: true, data: res.data };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

export async function assignOperationalComplaint(referenceNo, payload) {
  try {
    const res = await apiClient.post(`/api/operations/complaints/${referenceNo}/assign`, payload);
    return { success: true, data: res.data };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

export async function updateOperationalPriority(referenceNo, payload) {
  try {
    const res = await apiClient.post(`/api/operations/complaints/${referenceNo}/priority`, payload);
    return { success: true, data: res.data };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

export async function updateOperationalStatus(referenceNo, payload) {
  try {
    const res = await apiClient.post(`/api/operations/complaints/${referenceNo}/status`, payload);
    return { success: true, data: res.data };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

export async function addOperationalNote(referenceNo, payload) {
  try {
    const res = await apiClient.post(`/api/operations/complaints/${referenceNo}/notes`, payload);
    return { success: true, data: res.data };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

export async function submitComplaintFeedback(referenceNo, payload) {
  try {
    const res = await apiClient.post(`/api/operations/complaints/${referenceNo}/feedback`, payload);
    return { success: true, data: res.data };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

export async function fetchUserNotifications() {
  try {
    const res = await apiClient.get('/api/operations/notifications');
    return { success: true, data: res.data };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

export async function markNotificationRead(notificationId) {
  try {
    const res = await apiClient.post(`/api/operations/notifications/${notificationId}/read`);
    return { success: true, data: res.data };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

export async function fetchOperationalAnalytics() {
  try {
    const res = await apiClient.get('/api/operations/analytics/overview');
    return { success: true, data: res.data };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

/**
 * Pre-submission duplicate check advisory: POST /api/operations/complaints/check-duplicate
 */
export async function checkComplaintDuplicates(payload) {
  try {
    const res = await apiClient.post('/api/operations/complaints/check-duplicate', payload);
    return { success: true, data: res.data };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

/**
 * Admin Duplicate Review Queue: GET /api/operations/duplicates?status={status}
 */
export async function fetchDuplicateReviewQueue(status = 'PENDING') {
  try {
    const res = await apiClient.get(`/api/operations/duplicates?status=${encodeURIComponent(status)}`);
    return { success: true, data: res.data };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

/**
 * Admin Duplicate Action: POST /api/operations/duplicates/{id}/review
 * @param {number|string} id - Candidate pair ID
 * @param {Object} payload - { action: 'LINK' | 'DISMISS', reason: string }
 */
export async function reviewDuplicateCandidate(id, payload) {
  try {
    const res = await apiClient.post(`/api/operations/duplicates/${id}/review`, payload);
    return { success: true, data: res.data };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

/**
 * Atomic Citizen Complaint + Mandatory 2–5 BEFORE Photos Submission
 * POST /api/operations/complaints/submit-with-evidence
 */
export async function submitOperationalComplaintWithEvidence(formData, onUploadProgress) {
  try {
    const res = await apiClient.post('/api/operations/complaints/submit-with-evidence', formData, {
      headers: {
        'Content-Type': 'multipart/form-data',
      },
      onUploadProgress: onUploadProgress
        ? (evt) => {
            if (evt.total) {
              onUploadProgress(Math.round((evt.loaded * 100) / evt.total));
            }
          }
        : undefined,
    });
    return { success: true, data: res.data };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

/**
 * Citizen BEFORE Evidence Upload: POST /api/operations/complaints/{referenceNo}/citizen-evidence
 * @param {string} referenceNo
 * @param {FormData} formData
 * @param {Function} [onUploadProgress]
 */
export async function uploadCitizenEvidence(referenceNo, formData, onUploadProgress) {
  try {
    const res = await apiClient.post(`/api/operations/complaints/${referenceNo}/citizen-evidence`, formData, {
      headers: {
        'Content-Type': 'multipart/form-data',
      },
      onUploadProgress: onUploadProgress
        ? (evt) => {
            if (evt.total) {
              onUploadProgress(Math.round((evt.loaded * 100) / evt.total));
            }
          }
        : undefined,
    });
    return { success: true, data: res.data };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

/**
 * Phase 3: Staff upload completion evidence (multipart/form-data)
 * @param {string} referenceNo
 * @param {FormData} formData
 * @param {Function} [onUploadProgress]
 */
export async function uploadCompletionEvidence(referenceNo, formData, onUploadProgress) {
  try {
    const res = await apiClient.post(`/api/operations/complaints/${referenceNo}/evidence`, formData, {
      headers: {
        'Content-Type': 'multipart/form-data',
      },
      onUploadProgress: onUploadProgress
        ? (evt) => {
            if (evt.total) {
              onUploadProgress(Math.round((evt.loaded * 100) / evt.total));
            }
          }
        : undefined,
    });
    return { success: true, data: res.data };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

/**
 * Phase 3: Fetch evidence metadata list for complaint
 * @param {string} referenceNo
 */
export async function fetchComplaintEvidence(referenceNo) {
  try {
    const res = await apiClient.get(`/api/operations/complaints/${referenceNo}/evidence`);
    return { success: true, data: res.data };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

/**
 * Phase 3: Securely fetch evidence image blob with Authorization header (no URL query token leakage)
 * @param {number|string} evidenceId
 */
export async function fetchEvidenceImageBlob(evidenceId) {
  try {
    const res = await apiClient.get(`/api/operations/evidence/${evidenceId}/file`, {
      responseType: 'blob',
    });
    const blobUrl = URL.createObjectURL(res.data);
    return { success: true, url: blobUrl };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

/**
 * Phase 3: Admin verify complaint resolution (APPROVE or REJECT)
 * @param {string} referenceNo
 * @param {Object} payload - { action: 'APPROVE' | 'REJECT', rejection_reason?: string, notes?: string }
 */
export async function verifyComplaintResolution(referenceNo, payload) {
  try {
    const res = await apiClient.post(`/api/operations/complaints/${referenceNo}/verify`, payload);
    return { success: true, data: res.data };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

export async function fetchGeolocationConfig() {
  try {
    const res = await apiClient.get('/api/operations/config/geolocation');
    return { success: true, data: res.data };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

// ==================================================
// CIVIC REWARDS, DUAL LEADERBOARDS & RECOGNITION APIs
// ==================================================

export async function fetchMyRewardAccount() {
  try {
    const res = await apiClient.get('/api/rewards/me');
    return { success: true, data: res.data };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

export async function updateMyRewardPrivacy(payload) {
  try {
    const res = await apiClient.patch('/api/rewards/me/privacy', payload);
    return { success: true, data: res.data };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

export async function fetchMyPointsHistory(params = {}) {
  try {
    const res = await apiClient.get('/api/rewards/me/history', { params });
    return { success: true, data: res.data };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

export async function fetchMyBadges() {
  try {
    const res = await apiClient.get('/api/rewards/me/badges');
    return { success: true, data: res.data };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

export async function fetchMyRecognitions() {
  try {
    const res = await apiClient.get('/api/rewards/me/recognitions');
    return { success: true, data: res.data };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

export async function fetchLeaderboardPeriods() {
  try {
    const res = await apiClient.get('/api/rewards/leaderboards/periods');
    return { success: true, data: res.data };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

export async function fetchDualLeaderboard(params = {}) {
  try {
    const res = await apiClient.get('/api/rewards/leaderboards', { params });
    return { success: true, data: res.data };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

export async function downloadRecognitionCertificate(certificateNo) {
  try {
    const res = await apiClient.get(`/api/rewards/certificates/${certificateNo}/download`, {
      responseType: 'blob'
    });
    const url = URL.createObjectURL(res.data);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${certificateNo}.html`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    return { success: true };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

export async function fetchAdminRewardConfig() {
  try {
    const res = await apiClient.get('/api/rewards/admin/config');
    return { success: true, data: res.data };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

export async function updateAdminRewardConfig(payload) {
  try {
    const res = await apiClient.put('/api/rewards/admin/config', payload);
    return { success: true, data: res.data };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

export async function fetchAdminRewardTransactions(params = {}) {
  try {
    const res = await apiClient.get('/api/rewards/admin/transactions', { params });
    return { success: true, data: res.data };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

export async function createAdminManualAdjustment(payload) {
  try {
    const res = await apiClient.post('/api/rewards/admin/adjustments', payload);
    return { success: true, data: res.data };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

export async function fetchAdminSuspiciousAccounts() {
  try {
    const res = await apiClient.get('/api/rewards/admin/suspicious');
    return { success: true, data: res.data };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

export async function resolveAdminSuspiciousAccount(citizenId, note) {
  try {
    const res = await apiClient.post(`/api/rewards/admin/suspicious/${citizenId}/resolve`, null, {
      params: { note }
    });
    return { success: true, data: res.data };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

export async function fetchAdminBadges() {
  try {
    const res = await apiClient.get('/api/rewards/admin/badges');
    return { success: true, data: res.data };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

export async function updateAdminBadge(badgeId, payload) {
  try {
    const res = await apiClient.patch(`/api/rewards/admin/badges/${badgeId}`, payload);
    return { success: true, data: res.data };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

export async function fetchAdminLeaderboardInsights(period = 'ALL_TIME') {
  try {
    const res = await apiClient.get('/api/rewards/admin/insights', { params: { period } });
    return { success: true, data: res.data };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

export async function fetchAdminRecognitions(status) {
  try {
    const res = await apiClient.get('/api/rewards/admin/recognitions', {
      params: status ? { status } : {}
    });
    return { success: true, data: res.data };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

export async function createAdminRecognition(payload) {
  try {
    const res = await apiClient.post('/api/rewards/admin/recognitions', payload);
    return { success: true, data: res.data };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

export async function updateAdminRecognitionStatus(awardId, payload) {
  try {
    const res = await apiClient.patch(`/api/rewards/admin/recognitions/${awardId}`, payload);
    return { success: true, data: res.data };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

// ============================================================================
// OTP Recovery & Department Account Management
// ============================================================================

export async function requestOtpReset(email) {
  try {
    const res = await apiClient.post('/api/operations/auth/forgot-password/request', { email });
    return { success: true, data: res.data };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

export async function verifyOtpCode(email, otp) {
  try {
    const res = await apiClient.post('/api/operations/auth/forgot-password/verify', { email, otp });
    return { success: true, data: res.data };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

export async function resetPasswordWithOtp(resetToken, newPassword) {
  try {
    const res = await apiClient.post('/api/operations/auth/forgot-password/reset', {
      reset_token: resetToken,
      new_password: newPassword,
    });
    return { success: true, data: res.data };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

export async function fetchDepartmentAccounts() {
  try {
    const res = await apiClient.get('/api/operations/admin/department-accounts');
    return { success: true, data: res.data };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

export async function createDepartmentAccount(departmentId, loginEmail) {
  try {
    const res = await apiClient.post('/api/operations/admin/department-accounts', {
      department_id: departmentId,
      login_email: loginEmail,
    });
    return { success: true, data: res.data };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

export async function updateDepartmentAccountEmail(departmentId, loginEmail) {
  try {
    const res = await apiClient.put(`/api/operations/admin/department-accounts/${departmentId}/email`, {
      login_email: loginEmail,
    });
    return { success: true, data: res.data };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

export async function resetDepartmentAccountPassword(departmentId) {
  try {
    const res = await apiClient.post(`/api/operations/admin/department-accounts/${departmentId}/reset-password`);
    return { success: true, data: res.data };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

export async function resendDepartmentInvite(departmentId) {
  try {
    const res = await apiClient.post(`/api/operations/admin/department-accounts/${departmentId}/resend-invite`);
    return { success: true, data: res.data };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

export async function updateDepartmentAccountStatus(departmentId, isActive) {
  try {
    const res = await apiClient.patch(`/api/operations/admin/department-accounts/${departmentId}/status`, {
      is_active: isActive,
    });
    return { success: true, data: res.data };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

// ============================================================================
// Platform Owner / Super Admin APIs
// ============================================================================

export async function fetchOwnerOverview() {
  try {
    const res = await apiClient.get('/api/operations/owner/overview');
    return { success: true, data: res.data };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

export async function fetchOwnerAdmins() {
  try {
    const res = await apiClient.get('/api/operations/owner/admins');
    return { success: true, data: res.data?.admins || [] };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

export async function createOwnerAdmin(payload) {
  try {
    const res = await apiClient.post('/api/operations/owner/admins', payload);
    return { success: true, data: res.data };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

export async function updateOwnerAdmin(adminId, payload) {
  try {
    const res = await apiClient.put(`/api/operations/owner/admins/${adminId}`, payload);
    return { success: true, data: res.data };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

export async function toggleOwnerAdminStatus(adminId, isActive) {
  try {
    const res = await apiClient.patch(`/api/operations/owner/admins/${adminId}/status`, {
      is_active: isActive,
    });
    return { success: true, data: res.data };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

export async function resetOwnerAdminPassword(adminId) {
  try {
    const res = await apiClient.post(`/api/operations/owner/admins/${adminId}/reset-password`);
    return { success: true, data: res.data };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

export async function fetchOwnerWorkers(department) {
  try {
    const params = department && department !== 'ALL' ? { department } : {};
    const res = await apiClient.get('/api/operations/owner/workers', { params });
    return { success: true, data: res.data?.workers || [] };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

export async function toggleOwnerWorkerStatus(workerId, isActive) {
  try {
    const res = await apiClient.patch(`/api/operations/owner/workers/${workerId}/status`, {
      is_active: isActive,
    });
    return { success: true, data: res.data };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

export async function fetchOwnerAnalytics() {
  try {
    const res = await apiClient.get('/api/operations/owner/analytics');
    return { success: true, data: res.data };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

export async function downloadOwnerCsv(report = 'complaints') {
  try {
    const res = await apiClient.get('/api/operations/owner/analytics/export', {
      params: { report },
      responseType: 'blob',
    });
    const url = window.URL.createObjectURL(new Blob([res.data], { type: 'text/csv;charset=utf-8;' }));
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', report === 'departments' ? 'platform_department_summary.csv' : 'platform_complaints_report.csv');
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.URL.revokeObjectURL(url);
    return { success: true };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

export async function fetchOwnerSecurityAudit(limit = 50) {
  try {
    const res = await apiClient.get('/api/operations/owner/security-audit', { params: { limit } });
    return { success: true, data: res.data };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

export async function revokeUserSessions(userId) {
  try {
    const res = await apiClient.post(`/api/operations/owner/security-audit/revoke-sessions/${userId}`);
    return { success: true, data: res.data };
  } catch (error) {
    return { success: false, error: formatApiError(error) };
  }
}

export default apiClient;
