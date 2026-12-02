const { createApp, ref, onMounted, computed, watch, nextTick } = Vue;

const supabaseUrl = 'https://cjithgqbtwuxfxrauvax.supabase.co';
const supabaseKey = 'sb_publishable_lSgOgg-mkQ6cTOxnBe5ZBA_1Jt7nETG';

//const supabaseUrl = 'http://192.168.1.166:54321';
//const supabaseKey = '850181e4652dd023b7a98c58ae0d2d34bd487ee0cc3254aed6eda37307425907';
//const supabaseUrl = 'http://192.168.1.124:54121';
//const supabaseKey = 'sb_secret_N7UND0UgjKTVK-Uodkm0Hg_xSvEMPvz';
const supabase = window.supabase.createClient(supabaseUrl, supabaseKey);

// Robust truncation helper to skip floating-point binary gaps (like .42999... becoming .43)
const floor2 = (v) => {
    if (v === null || v === undefined || v === '') return 0;
    const num = Number(v);
    if (isNaN(num)) return 0;
    const s = num.toFixed(4); // Rounds to 4th decimal to clean ghost bits
    return Number(s.slice(0, -2)); // Truncates to 2nd decimal
};

const floor1 = (v) => {
    if (v === null || v === undefined || v === '') return 0;
    const num = Number(v);
    if (isNaN(num)) return 0;
    return Math.floor((num + 0.00001) * 10) / 10;
};

const getISODate = (d = new Date()) => {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
};

createApp({
    setup() {
        const initialHash = window.location.hash.replace('#', '');
        const validTabsList = ['home', 'history', 'settings', 'delivery', 'calculator', 'drawer', 'attendance', 'pre_melt', 'price_locks', 'realtime_price'];
        const currentTab = ref(validTabsList.includes(initialHash) ? initialHash : 'home');
        const user = ref(null);
        const showAuth = ref(false);
        const authForm = ref({ email: '', password: '' });
        const authError = ref('');
        const authLoading = ref(false);
        const mobileMenuOpen = ref(false);
        let pauseCustomerWatch = false;
        const lastSignature = ref(null);
        const productPhoto = ref(null);
        const viewingPhoto = ref(null);
        const readCardLoading = ref(false); // ID Card Reading State
        const showSignatureModal = ref(false);
        const modalHasSignature = ref(false);
        const showCameraModal = ref(false);
        let signaturePad = null;
        let cameraStream = null;

        // Roles
        const isAdmin = computed(() => user.value && user.value.email === 'admin@kritgold.com');
        const isMerchant = computed(() => user.value && user.value.email.endsWith('@krittrade.com'));
        const isEmployee = computed(() => user.value && user.value.email !== 'admin@kritgold.com' && !isMerchant.value);
        const isLoggedIn = computed(() => user.value !== null);

        // JK Gold Realtime
        const jkRealtimeGoldBuy = ref(0);
        const jkRealtimeGoldSell = ref(0);
        const jkRealtimeGoldTime = ref('');
        const jkPriceFlashBuy = ref(false);
        const jkPriceFlashSell = ref(false);
        let jkPriceInterval = null;
        let jkScheduleCheckInterval = null;

        const clearJkRealtimePrices = () => {
            jkRealtimeGoldBuy.value = 0;
            jkRealtimeGoldSell.value = 0;
            jkRealtimeGoldTime.value = '';
            jkPriceFlashBuy.value = false;
            jkPriceFlashSell.value = false;
        };

        const stopJkRealtimeTimers = () => {
            if (jkPriceInterval) {
                clearInterval(jkPriceInterval);
                jkPriceInterval = null;
            }
            if (jkScheduleCheckInterval) {
                clearInterval(jkScheduleCheckInterval);
                jkScheduleCheckInterval = null;
            }
        };

        const fetchJkRealtimePrices = async () => {
            if (!isMerchant.value || currentTab.value !== 'realtime_price') return;
            currentLockClockTick.value = Date.now();
            if (!lockScheduleLoaded.value || Date.now() - lastLockScheduleLoadedAt > 30000) {
                await loadMerchantLockSchedule();
                currentLockClockTick.value = Date.now();
            }
            if (!isMerchantLockOpen.value) {
                clearJkRealtimePrices();
                return;
            }
            try {
                const res = await fetch('https://gold-realtime.kritgold.workers.dev/');
                const responseJson = await res.json();

                // Re-check in case lock closed while request was in flight
                if (!isMerchantLockOpen.value) {
                    clearJkRealtimePrices();
                    return;
                }

                // The API returns { success: true, data: { bar_buy: 123, bar_sell: 123, updated_at: 123456.78 } }
                if (responseJson && responseJson.data) {
                    const priceData = responseJson.data;

                    const newBuy = priceData.bar_buy || 0;
                    const newSell = priceData.bar_sell || 0;

                    if (jkRealtimeGoldBuy.value !== 0 && jkRealtimeGoldBuy.value !== newBuy) {
                        jkPriceFlashBuy.value = true;
                        setTimeout(() => jkPriceFlashBuy.value = false, 800);
                    }
                    if (jkRealtimeGoldSell.value !== 0 && jkRealtimeGoldSell.value !== newSell) {
                        jkPriceFlashSell.value = true;
                        setTimeout(() => jkPriceFlashSell.value = false, 800);
                    }

                    jkRealtimeGoldBuy.value = newBuy;
                    jkRealtimeGoldSell.value = newSell;

                    if (priceData.updated_at) {
                        const dt = new Date(priceData.updated_at * 1000);
                        jkRealtimeGoldTime.value = dt.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
                    }
                }
            } catch (e) {
                console.error("Error fetching realtime gold price from Worker:", e);
            }
        };

        // Gold Price Locks
        const showLockModal = ref(false);
        const lockModalData = ref({
            type: 'buy', // 'buy' or 'sell'
            price: 0,
            weight_baht: 1,
        });

        const showTargetModal = ref(false);

        const showSplitLockModal = ref(false);
        const splitLockData = ref({ originalLock: null, newWeight1: 0, newWeight2: 0 });

        const openSplitLockModal = (lock) => {
            if (!lock || Number(lock.weight_baht) <= 1) {
                showAppModal('alert', 'ไม่สามารถแบ่งรายการได้', 'น้ำหนักทอง 1 บาทหรือน้อยกว่า ไม่สามารถแบ่งรายการได้');
                return;
            }
            splitLockData.value = {
                originalLock: lock,
                newWeight1: Number(lock.weight_baht) / 2,
                newWeight2: Number(lock.weight_baht) / 2
            };
            showSplitLockModal.value = true;
        };

        const confirmSplitLock = async () => {
            const lock = splitLockData.value.originalLock;
            const w1 = Number(splitLockData.value.newWeight1);
            const w2 = Number(splitLockData.value.newWeight2);

            if (!lock || Number(lock.weight_baht) <= 1) {
                await showAppModal('error', 'ข้อผิดพลาด', 'น้ำหนักทอง 1 บาทหรือน้อยกว่า ไม่สามารถแบ่งรายการได้');
                return;
            }

            if (w1 <= 0 || w2 <= 0 || Math.abs((w1 + w2) - Number(lock.weight_baht)) > 0.0001) {
                await showAppModal('error', 'ข้อผิดพลาด', 'น้ำหนักที่แบ่งไม่ถูกต้อง (ผลรวมต้องเท่ากับน้ำหนักเดิม)');
                return;
            }

            saving.value = true;
            try {
                // Update original lock weight
                const { error: err1 } = await supabase.from('gold_locks')
                    .update({ weight_baht: w1 })
                    .eq('id', lock.id);
                if (err1) throw err1;

                // Insert new lock
                const { error: err2 } = await supabase.from('gold_locks')
                    .insert({
                        merchant_email: lock.merchant_email,
                        merchant_name: lock.merchant_name,
                        type: lock.type,
                        locked_price: lock.locked_price,
                        weight_baht: w2,
                        status: lock.status,
                        created_at: lock.created_at
                    });
                if (err2) throw err2;

                await loadLocks();
                showSplitLockModal.value = false;
                await showAppModal('alert', 'สำเร็จ', 'แบ่งรายการล็อคสำเร็จ');
            } catch (error) {
                console.error(error);
                await showAppModal('error', 'ข้อผิดพลาด', 'ไม่สามารถแบ่งรายการได้');
            } finally {
                saving.value = false;
            }
        };

        const merchantLocks = ref([]);
        const allLocks = ref([]);
        const pendingLocks = ref([]);
        let lastPendingLocksLoadedAt = 0;

        // Merchant Lock Operating Hours Schedule
        const LOCK_SCHEDULE_DAYS = [
            { value: 0, short: 'อา.', full: 'อาทิตย์' },
            { value: 1, short: 'จ.', full: 'จันทร์' },
            { value: 2, short: 'อ.', full: 'อังคาร' },
            { value: 3, short: 'พ.', full: 'พุธ' },
            { value: 4, short: 'พฤ.', full: 'พฤหัสบดี' },
            { value: 5, short: 'ศ.', full: 'ศุกร์' },
            { value: 6, short: 'ส.', full: 'เสาร์' }
        ];

        const merchantLockSchedule = ref({
            enabled: true, // true = ให้ล็อคราคา (ตามช่วงเวลาที่กำหนด), false = ไม่ให้ล็อคราคา
            startTime: '09:00',
            endTime: '17:00',
            days: [0, 1, 2, 3, 4, 5, 6]
        });
        const currentLockClockTick = ref(Date.now());
        const lockScheduleLoaded = ref(false);
        let lastLockScheduleLoadedAt = 0;

        const parseLockTimeToMinutes = (timeStr, fallbackMinutes) => {
            if (!timeStr || typeof timeStr !== 'string') return fallbackMinutes;
            const parts = timeStr.split(':');
            if (parts.length < 2) return fallbackMinutes;
            const h = Number(parts[0]);
            const m = Number(parts[1]);
            if (isNaN(h) || isNaN(m) || h < 0 || h > 23 || m < 0 || m > 59) return fallbackMinutes;
            return h * 60 + m;
        };

        const evaluateMerchantLockSchedule = (schedule, nowMs = Date.now()) => {
            if (!schedule) return true;
            if (!schedule.enabled) return false;
            const days = Array.isArray(schedule.days) ? schedule.days.map(Number) : [0, 1, 2, 3, 4, 5, 6];
            if (days.length === 0) return false;

            // Convert to Thailand time (UTC+7)
            const thDate = new Date(nowMs + 7 * 60 * 60 * 1000);
            const currentDay = thDate.getUTCDay();
            const currentMinutes = thDate.getUTCHours() * 60 + thDate.getUTCMinutes();

            const startMin = parseLockTimeToMinutes(schedule.startTime, 9 * 60);
            const endMin = parseLockTimeToMinutes(schedule.endTime, 17 * 60);

            if (startMin === endMin) {
                return days.includes(currentDay);
            }
            if (startMin < endMin) {
                return days.includes(currentDay) && currentMinutes >= startMin && currentMinutes < endMin;
            }
            // Overnight range (e.g., 09:00 - 02:00 next day)
            if (currentMinutes >= startMin) {
                return days.includes(currentDay);
            }
            if (currentMinutes < endMin) {
                const prevDay = (currentDay + 6) % 7;
                return days.includes(prevDay);
            }
            return false;
        };

        const formatLockScheduleDaysText = (days) => {
            if (!Array.isArray(days) || days.length === 0) return 'ปิดทุกวัน';
            const sorted = [...new Set(days.map(Number))].sort((a, b) => a - b);
            if (sorted.length === 7) return 'ทุกวัน';
            if (sorted.length === 5 && sorted.join(',') === '1,2,3,4,5') return 'จันทร์ - ศุกร์';
            if (sorted.length === 6 && sorted.join(',') === '1,2,3,4,5,6') return 'จันทร์ - เสาร์';
            return sorted.map(d => LOCK_SCHEDULE_DAYS.find(x => x.value === d)?.short || '').filter(Boolean).join(', ');
        };

        const isMerchantLockOpen = computed(() => {
            return evaluateMerchantLockSchedule(merchantLockSchedule.value, currentLockClockTick.value);
        });

        const isLockScheduleOvernight = computed(() => {
            const s = parseLockTimeToMinutes(merchantLockSchedule.value.startTime, 540);
            const e = parseLockTimeToMinutes(merchantLockSchedule.value.endTime, 1020);
            return s > e;
        });

        const merchantLockScheduleSummary = computed(() => {
            const s = merchantLockSchedule.value;
            if (!s.enabled) return 'ปิดไม่ให้ล็อคราคา';
            if (!Array.isArray(s.days) || s.days.length === 0) return 'ปิดรับล็อคราคาทุกวัน';
            const daysText = formatLockScheduleDaysText(s.days);
            const startMin = parseLockTimeToMinutes(s.startTime, 540);
            const endMin = parseLockTimeToMinutes(s.endTime, 1020);
            if (startMin === endMin) {
                return `เปิดตลอด 24 ชม. (${daysText})`;
            }
            const overnightNote = isLockScheduleOvernight.value ? ' (ข้ามวัน)' : '';
            return `${s.startTime || '09:00'} - ${s.endTime || '17:00'} น.${overnightNote} (${daysText})`;
        });

        const getLockClosedAlertInfo = (actionLabel = 'ล็อคราคา') => {
            if (!merchantLockSchedule.value.enabled) {
                return {
                    title: 'ปิดรับการล็อคราคา',
                    message: `ขณะนี้ทางร้านปิดไม่ให้${actionLabel}ชั่วคราว กรุณาติดต่อเจ้าหน้าที่`
                };
            }
            return {
                title: 'นอกเวลาทำการล็อคราคา',
                message: `ขณะนี้อยู่นอกเวลาที่เปิดให้${actionLabel}\nช่วงเวลาที่เปิดให้บริการ: ${merchantLockScheduleSummary.value}`
            };
        };

        const applyMerchantLockScheduleSetting = (settingRow) => {
            if (!settingRow) return;
            try {
                const parsed = settingRow.value_text ? JSON.parse(settingRow.value_text) : {};
                merchantLockSchedule.value = {
                    enabled: parsed.enabled !== undefined ? Boolean(parsed.enabled) : Number(settingRow.value) === 1,
                    startTime: parsed.startTime || '09:00',
                    endTime: parsed.endTime || '17:00',
                    days: Array.isArray(parsed.days) ? parsed.days.map(Number) : [0, 1, 2, 3, 4, 5, 6]
                };
            } catch (e) {
                console.error('Error parsing merchant_lock_schedule:', e);
            } finally {
                lockScheduleLoaded.value = true;
            }
        };

        const loadMerchantLockSchedule = async () => {
            lastLockScheduleLoadedAt = Date.now();
            try {
                const { data, error } = await supabase
                    .from('global_settings')
                    .select('key, value, value_text')
                    .eq('key', 'merchant_lock_schedule')
                    .maybeSingle();
                if (!error && data) {
                    applyMerchantLockScheduleSetting(data);
                }
            } catch (err) {
                console.error('Error loading merchant_lock_schedule:', err);
            } finally {
                lockScheduleLoaded.value = true;
            }
        };

        const toggleLockScheduleDay = (dayVal) => {
            const current = Array.isArray(merchantLockSchedule.value.days) ? [...merchantLockSchedule.value.days] : [];
            const idx = current.indexOf(dayVal);
            if (idx >= 0) {
                current.splice(idx, 1);
            } else {
                current.push(dayVal);
                current.sort((a, b) => a - b);
            }
            merchantLockSchedule.value = { ...merchantLockSchedule.value, days: current };
        };

        const setLockScheduleDayPreset = (preset) => {
            let days = [0, 1, 2, 3, 4, 5, 6];
            if (preset === 'weekdays') days = [1, 2, 3, 4, 5];
            else if (preset === 'mon_sat') days = [1, 2, 3, 4, 5, 6];
            merchantLockSchedule.value = { ...merchantLockSchedule.value, days };
        };

        const saveMerchantLockSchedule = async () => {
            if (!isAdmin.value) return;
            if (!merchantLockSchedule.value.startTime || !merchantLockSchedule.value.endTime) {
                await showAppModal('error', 'ข้อมูลไม่ครบถ้วน', 'กรุณาระบุเวลาเปิดและเวลาปิดให้ครบถ้วน');
                return;
            }
            saving.value = true;
            try {
                const payload = {
                    enabled: Boolean(merchantLockSchedule.value.enabled),
                    startTime: merchantLockSchedule.value.startTime,
                    endTime: merchantLockSchedule.value.endTime,
                    days: Array.isArray(merchantLockSchedule.value.days) ? merchantLockSchedule.value.days.map(Number) : []
                };
                const { error } = await supabase.from('global_settings').upsert({
                    key: 'merchant_lock_schedule',
                    value: payload.enabled ? 1 : 0,
                    value_text: JSON.stringify(payload)
                }, { onConflict: 'key' });
                if (error) throw error;
                currentLockClockTick.value = Date.now();
                await showAppModal('alert', 'สำเร็จ', 'บันทึกการตั้งค่าเวลาเปิด-ปิดล็อคราคาเรียบร้อยแล้ว');
            } catch (err) {
                console.error('Error saving merchant lock schedule:', err);
                await showAppModal('error', 'ข้อผิดพลาด', 'ไม่สามารถบันทึกได้: ' + (err.message || ''));
            } finally {
                saving.value = false;
            }
        };

        const selectedMerchantLocks = ref([]);
        const selectedAdminLocks = ref([]);
        const currentBillLocks = ref([]); // Tracks which locks are being turned into a bill
        const lockedBillPrice = ref(null); // Preserves locked price until bill is printed

        const showActiveLockSuggestions = ref(false);
        const activeLockFilter = ref('');
        const showHistoryLockSuggestions = ref(false);
        const historyLockFilter = ref('');

        const getLocalISODate = () => {
            const d = new Date();
            const offset = d.getTimezoneOffset() * 60000;
            return (new Date(d - offset)).toISOString().split('T')[0];
        };

        const adminLockStartFilter = ref(`${getLocalISODate()}T00:00`); // YYYY-MM-DDTHH:mm
        const adminLockEndFilter = ref(`${getLocalISODate()}T23:59`); // YYYY-MM-DDTHH:mm

        const merchantLockStartFilter = ref(`${getLocalISODate()}T00:00`);
        const merchantLockEndFilter = ref(`${getLocalISODate()}T23:59`);

        const merchantActiveLocks = computed(() => {
            return merchantLocks.value.filter(l => l.status === 'pending');
        });

        const merchantHistoryLocks = computed(() => {
            let locks = merchantLocks.value.filter(l => l.status !== 'pending');
            if (merchantLockStartFilter.value) {
                const start = new Date(merchantLockStartFilter.value).getTime();
                locks = locks.filter(l => l.created_at && new Date(l.created_at).getTime() >= start);
            }
            if (merchantLockEndFilter.value) {
                const end = new Date(merchantLockEndFilter.value).getTime();
                locks = locks.filter(l => l.created_at && new Date(l.created_at).getTime() <= end);
            }
            return locks;
        });

        const groupedMerchantActiveLocks = computed(() => {
            const groups = [];
            const tempMap = new Map();

            merchantActiveLocks.value.forEach(lock => {
                const key = lock.transaction_id || `lock_${lock.id}`;
                if (!tempMap.has(key)) {
                    tempMap.set(key, []);
                }
                tempMap.get(key).push(lock);
            });

            tempMap.forEach((locks, key) => {
                groups.push({ key, locks });
            });
            return groups;
        });

        const groupedMerchantHistoryLocks = computed(() => {
            const groups = [];
            const tempMap = new Map();

            merchantHistoryLocks.value.forEach(lock => {
                const key = lock.transaction_id || `lock_${lock.id}`;
                if (!tempMap.has(key)) {
                    tempMap.set(key, []);
                }
                tempMap.get(key).push(lock);
            });

            tempMap.forEach((locks, key) => {
                groups.push({ key, locks });
            });
            return groups;
        });

        const activeAdminLocks = computed(() => {
            let locks = allLocks.value.filter(l => l.status === 'pending');
            if (activeLockFilter.value) {
                const filterText = activeLockFilter.value.trim().toLowerCase();
                locks = locks.filter(l => {
                    const resolvedName = (merchantEmailMappings.value && (merchantEmailMappings.value[l.merchant_email] || (l.merchant_email && merchantEmailMappings.value[l.merchant_email.toLowerCase()]))) || l.merchant_name || l.merchant_email || '';
                    return resolvedName.toLowerCase().includes(filterText);
                });
            }
            return locks;
        });

        const expandedLockGroups = ref({});
        const toggleExpandLockGroup = (key) => {
            expandedLockGroups.value[key] = !expandedLockGroups.value[key];
        };

        const groupedActiveAdminLocks = computed(() => {
            // Group active pending locks by merchant_email and type
            const groupsMap = new Map();
            activeAdminLocks.value.forEach(lock => {
                const email = (lock.merchant_email || lock.merchant_name || 'unknown').trim().toLowerCase();
                const type = lock.type || 'buy';
                const groupKey = `${email}_${type}`;

                if (!groupsMap.has(groupKey)) {
                    const resolvedName = (merchantEmailMappings.value && (merchantEmailMappings.value[lock.merchant_email] || (lock.merchant_email && merchantEmailMappings.value[lock.merchant_email.toLowerCase()]))) || lock.merchant_name || lock.merchant_email || '';
                    groupsMap.set(groupKey, {
                        key: groupKey,
                        merchant_email: lock.merchant_email,
                        merchant_name: resolvedName,
                        type: type,
                        locks: [],
                        total_weight: 0,
                        total_amount: 0,
                        average_price: 0,
                        latest_created_at: lock.created_at,
                        ids: [],
                        status: 'pending'
                    });
                }

                const group = groupsMap.get(groupKey);
                group.locks.push(lock);
                group.ids.push(lock.id);

                const w = Number(lock.weight_baht) || 0;
                const p = Number(lock.locked_price) || 0;
                group.total_weight += w;
                group.total_amount += (w * p);

                if (new Date(lock.created_at) > new Date(group.latest_created_at)) {
                    group.latest_created_at = lock.created_at;
                }
            });

            const result = [];
            groupsMap.forEach(group => {
                group.total_weight = Math.round(group.total_weight * 1000) / 1000;
                group.average_price = group.total_weight > 0 ? (group.total_amount / group.total_weight) : 0;
                group.locks.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
                result.push(group);
            });

            // Sort groups by latest_created_at desc
            result.sort((a, b) => new Date(b.latest_created_at) - new Date(a.latest_created_at));
            return result;
        });

        const isLockGroupSelected = (group) => {
            return group.ids.length > 0 && group.ids.every(id => selectedAdminLocks.value.includes(id));
        };

        const isLockGroupIndeterminate = (group) => {
            const selectedCount = group.ids.filter(id => selectedAdminLocks.value.includes(id)).length;
            return selectedCount > 0 && selectedCount < group.ids.length;
        };

        const toggleLockGroupSelection = (group) => {
            if (isLockGroupSelected(group)) {
                selectedAdminLocks.value = selectedAdminLocks.value.filter(id => !group.ids.includes(id));
            } else {
                const toAdd = group.ids.filter(id => !selectedAdminLocks.value.includes(id));
                selectedAdminLocks.value = [...selectedAdminLocks.value, ...toAdd];
            }
        };

        const updateGroupLockStatus = async (group, status) => {
            if (!isAdmin.value) {
                await showAppModal('error', 'ไม่มีสิทธิ์', 'เฉพาะผู้ดูแลระบบเท่านั้นที่สามารถเปลี่ยนสถานะได้');
                return;
            }
            const { error } = await supabase.from('gold_locks').update({
                status,
                updated_at: new Date().toISOString()
            }).in('id', group.ids);
            if (error) {
                await showAppModal('error', 'ข้อผิดพลาด', 'ไม่สามารถเปลี่ยนสถานะได้: ' + error.message);
            } else {
                await loadLocks();
            }
        };

        const deleteGroupLocks = async (group) => {
            if (!isAdmin.value) {
                await showAppModal('error', 'ไม่มีสิทธิ์', 'เฉพาะผู้ดูแลระบบเท่านั้นที่สามารถลบรายการได้');
                return;
            }
            const countText = group.locks.length > 1 ? `ทั้งหมด ${group.locks.length} รายการ` : 'รายการนี้';
            if (await showAppModal('confirm', 'ยืนยันการลบ', `คุณแน่ใจหรือไม่ว่าต้องการลบรายการล็อคราคาของ "${group.merchant_name || group.merchant_email}" (${countText})?`)) {
                const { error } = await supabase.from('gold_locks').delete().in('id', group.ids);
                if (error) {
                    await showAppModal('error', 'ข้อผิดพลาด', 'ไม่สามารถลบรายการได้');
                } else {
                    await loadLocks();
                }
            }
        };

        const historyAdminLocks = computed(() => {
            let locks = allLocks.value.filter(l => l.status !== 'pending');
            if (adminLockStartFilter.value) {
                const start = new Date(adminLockStartFilter.value).getTime();
                locks = locks.filter(l => l.created_at && new Date(l.created_at).getTime() >= start);
            }
            if (adminLockEndFilter.value) {
                const end = new Date(adminLockEndFilter.value).getTime();
                locks = locks.filter(l => l.created_at && new Date(l.created_at).getTime() <= end);
            }
            if (historyLockFilter.value) {
                const filterText = historyLockFilter.value.trim().toLowerCase();
                locks = locks.filter(l => {
                    const resolvedName = (merchantEmailMappings.value && (merchantEmailMappings.value[l.merchant_email] || (l.merchant_email && merchantEmailMappings.value[l.merchant_email.toLowerCase()]))) || l.merchant_name || l.merchant_email || '';
                    return resolvedName.toLowerCase().includes(filterText);
                });
            }
            return locks;
        });

        const uniqueLockMerchants = computed(() => {
            const m = new Set();
            allLocks.value.forEach(l => {
                const resolvedName = merchantEmailMappings.value[l.merchant_email] || l.merchant_name || l.merchant_email;
                if (resolvedName) m.add(resolvedName);
            });
            return Array.from(m);
        });

        const activeLockSuggestions = computed(() => {
            if (!activeLockFilter.value) return [];
            const query = activeLockFilter.value.toLowerCase().trim();
            return uniqueLockMerchants.value.filter(m =>
                m.toLowerCase().includes(query) && m !== activeLockFilter.value.trim()
            );
        });

        const historyLockSuggestions = computed(() => {
            if (!historyLockFilter.value) return [];
            const query = historyLockFilter.value.toLowerCase().trim();
            return uniqueLockMerchants.value.filter(m =>
                m.toLowerCase().includes(query) && m !== historyLockFilter.value.trim()
            );
        });

        const selectActiveLockFilter = (name) => {
            activeLockFilter.value = name;
            showActiveLockSuggestions.value = false;
        };

        const selectHistoryLockFilter = (name) => {
            historyLockFilter.value = name;
            showHistoryLockSuggestions.value = false;
        };

        const totalMerchantLockAmount = computed(() => {
            const itemsToSum = merchantActiveLocks.value.filter(lock => selectedMerchantLocks.value.includes(lock.id));
            return itemsToSum.reduce((sum, lock) => sum + (Number(lock.locked_price) * Number(lock.weight_baht)), 0);
        });
        const totalMerchantLockWeight = computed(() => {
            const itemsToSum = merchantActiveLocks.value.filter(lock => selectedMerchantLocks.value.includes(lock.id));
            return itemsToSum.reduce((sum, lock) => sum + Number(lock.weight_baht), 0);
        });
        const averageMerchantLockPrice = computed(() => {
            return totalMerchantLockWeight.value > 0 ? totalMerchantLockAmount.value / totalMerchantLockWeight.value : 0;
        });



        const totalAdminLockAmount = computed(() => {
            const itemsToSum = allLocks.value.filter(lock => selectedAdminLocks.value.includes(lock.id));
            return itemsToSum.reduce((sum, lock) => sum + (Number(lock.locked_price) * Number(lock.weight_baht)), 0);
        });
        const totalAdminLockWeight = computed(() => {
            const itemsToSum = allLocks.value.filter(lock => selectedAdminLocks.value.includes(lock.id));
            return itemsToSum.reduce((sum, lock) => sum + Number(lock.weight_baht), 0);
        });
        const averageAdminLockPrice = computed(() => {
            return totalAdminLockWeight.value > 0 ? totalAdminLockAmount.value / totalAdminLockWeight.value : 0;
        });

        const selectAllMerchantLocks = computed({
            get: () => merchantActiveLocks.value.length > 0 && selectedMerchantLocks.value.length === merchantActiveLocks.value.length,
            set: (value) => {
                if (value) {
                    selectedMerchantLocks.value = merchantActiveLocks.value.map(l => l.id);
                } else {
                    selectedMerchantLocks.value = [];
                }
            }
        });

        const selectAllAdminLocks = computed({
            get: () => activeAdminLocks.value.length > 0 && selectedAdminLocks.value.length === activeAdminLocks.value.length,
            set: (value) => {
                if (value) {
                    selectedAdminLocks.value = activeAdminLocks.value.map(l => l.id);
                } else {
                    selectedAdminLocks.value = [];
                }
            }
        });

        const openLockModal = async (type) => {
            currentLockClockTick.value = Date.now();
            if (!isMerchantLockOpen.value) {
                const info = getLockClosedAlertInfo('ล็อคราคา');
                await showAppModal('alert', info.title, info.message);
                return;
            }
            lockModalData.value = {
                type: type,
                price: type === 'buy' ? jkRealtimeGoldBuy.value : jkRealtimeGoldSell.value,
                weight_baht: 1
            };
            showLockModal.value = true;
        };

        const adjustLockWeight = (amount) => {
            const newWeight = lockModalData.value.weight_baht + amount;
            if (newWeight > 0) {
                lockModalData.value.weight_baht = newWeight;
            }
        };

        const adjustTargetWeight = (amount) => {
            const newWeight = Number(targetForm.value.weight) + amount;
            if (newWeight > 0) {
                targetForm.value.weight = newWeight;
            }
        };

        const triggerJkGoldBill = async ({ price, weight_baht, type, merchant_name, lock_id }) => {
            try {
                const res = await fetch('/api/jk_bill', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        price: price,
                        weight_baht: weight_baht,
                        type: type || 'buy',
                        merchant_name: merchant_name,
                        lock_id: lock_id
                    })
                });
                const data = await res.json();
                if (data.ok) {
                    console.log('JK-Gold bill sent successfully:', data);
                } else {
                    console.warn('JK-Gold bill warning:', data);
                }
                return data;
            } catch (e) {
                console.error('Error triggering JK-Gold bill:', e);
                return { ok: false, error: e.message };
            }
        };

        const confirmLockPrice = async () => {
            if (lockModalData.value.weight_baht <= 0) return;

            await loadMerchantLockSchedule();
            currentLockClockTick.value = Date.now();
            if (!isMerchantLockOpen.value) {
                showLockModal.value = false;
                const info = getLockClosedAlertInfo('ล็อคราคา');
                await showAppModal('alert', info.title, info.message);
                return;
            }

            const merchantName = user.value.user_metadata?.full_name || merchantEmailMappings.value[user.value.email] || user.value.email;
            const { data: insertedData, error } = await supabase.from('gold_locks').insert([{
                merchant_email: user.value.email,
                merchant_name: merchantName,
                type: lockModalData.value.type,
                locked_price: lockModalData.value.price,
                weight_baht: lockModalData.value.weight_baht,
                status: 'pending'
            }]).select();

            if (error) {
                await showAppModal('error', 'ข้อผิดพลาด', 'ไม่สามารถบันทึกรายการล็อคราคาได้: ' + error.message);
            } else {
                showLockModal.value = false;
                const lockId = insertedData?.[0]?.id;

                // ยิงบิลไปยัง JK-Gold ทันที
                triggerJkGoldBill({
                    price: lockModalData.value.price,
                    weight_baht: lockModalData.value.weight_baht,
                    type: lockModalData.value.type,
                    merchant_name: merchantName,
                    lock_id: lockId
                });

                const typeLabel = lockModalData.value.type === 'buy' ? 'รับซื้อ' : (lockModalData.value.type === 'sell' ? 'ขายออก' : lockModalData.value.type);
                const totalAmount = lockModalData.value.price * lockModalData.value.weight_baht;
                const msg = `🔒 พ่อค้า ${merchantName} ล็อคราคาทอง\nประเภท: ${typeLabel}\nราคา: ฿${lockModalData.value.price.toLocaleString()}\nน้ำหนัก: ${lockModalData.value.weight_baht} บาททอง\nยอดรวม: ฿${totalAmount.toLocaleString()}`;
                sendTelegramNotify(msg);

                await showAppModal('alert', 'สำเร็จ', 'บันทึกรายการล็อคราคาเรียบร้อยแล้ว');
                loadLocks();
            }
        };

        const loadPendingLocks = async (force = false) => {
            if (!isLoggedIn.value || (!isAdmin.value && !isEmployee.value)) return;
            if (!force && Date.now() - lastPendingLocksLoadedAt < 30000) return;
            lastPendingLocksLoadedAt = Date.now();
            try {
                const { data, error } = await supabase
                    .from('gold_locks')
                    .select('id, merchant_email, merchant_name, type, locked_price, weight_baht, status')
                    .eq('status', 'pending')
                    .order('created_at', { ascending: false });
                if (!error && data) {
                    pendingLocks.value = data;
                }
            } catch (err) {
                console.error('Error loading pending locks:', err);
            }
        };

        const loadLocks = async () => {
            if (!isLoggedIn.value) return;
            if (isAdmin.value || isEmployee.value) {
                const { data } = await supabase.from('gold_locks').select('*').order('created_at', { ascending: false });
                if (data) {
                    allLocks.value = data;
                    pendingLocks.value = data.filter(l => l.status === 'pending');
                    lastPendingLocksLoadedAt = Date.now();
                    // Do not auto-select all; retain only existing pending selections
                    selectedAdminLocks.value = selectedAdminLocks.value.filter(id => data.some(l => l.id === id && l.status === 'pending'));
                }
            }
            if (isMerchant.value) {
                const { data } = await supabase.from('gold_locks').select('*').eq('merchant_email', user.value.email).order('created_at', { ascending: false });
                if (data) {
                    merchantLocks.value = data;
                    selectedMerchantLocks.value = selectedMerchantLocks.value.filter(id => data.some(l => l.id === id));
                }
            }
        };

        const deleteLock = async (id) => {
            if (!isAdmin.value) {
                await showAppModal('error', 'ไม่มีสิทธิ์', 'เฉพาะผู้ดูแลระบบเท่านั้นที่สามารถลบรายการได้');
                return;
            }
            if (confirm('ต้องการลบรายการนี้ใช่หรือไม่?')) {
                await supabase.from('gold_locks').delete().eq('id', id);
                loadLocks();
            }
        };

        const updateLockStatus = async (id, status) => {
            if (!isAdmin.value) {
                await showAppModal('error', 'ไม่มีสิทธิ์', 'เฉพาะผู้ดูแลระบบเท่านั้นที่สามารถเปลี่ยนสถานะได้');
                return;
            }
            await supabase.from('gold_locks').update({ status, updated_at: new Date().toISOString() }).eq('id', id);
            loadLocks();
        };

        const createBillFromLocks = async () => {
            if (selectedAdminLocks.value.length === 0) {
                await showAppModal('error', 'ข้อผิดพลาด', 'กรุณาเลือกรายการล็อคราคาอย่างน้อย 1 รายการ');
                return;
            }

            // Get selected lock objects
            const selectedItems = allLocks.value.filter(lock => selectedAdminLocks.value.includes(lock.id));

            // Check if all selected items belong to the same merchant
            const firstMerchantEmail = selectedItems[0].merchant_email;
            const allSameMerchant = selectedItems.every(item => item.merchant_email === firstMerchantEmail);

            if (!allSameMerchant) {
                await showAppModal('error', 'ข้อผิดพลาด', 'ไม่สามารถทำบิลรวมกันได้ กรุณาเลือกเฉพาะรายการของพ่อค้าคนเดียวกัน');
                return;
            }

            let finalName = selectedItems[0].merchant_name || firstMerchantEmail;
            if (merchantEmailMappings.value[firstMerchantEmail]) {
                finalName = merchantEmailMappings.value[firstMerchantEmail];
            }

            // Populate calculator form
            calcForm.value.type = 'tong_lom';
            calcForm.value.customerName = finalName;
            calcForm.value.weight = '';
            const avgPrice = Number(averageAdminLockPrice.value).toFixed(2);
            calcForm.value.manualPrice = avgPrice;
            lockedBillPrice.value = avgPrice;

            // Store the locks that we are currently billing
            currentBillLocks.value = [...selectedAdminLocks.value];
            selectedAdminLocks.value = []; // Clear selection

            // Redirect to calculator tab
            currentTab.value = 'calculator';

            // Auto-fetch customer info (ID card, phone, signature) if name exists
            if (finalName && finalName.trim().length >= 3) {
                fetchCustomerByField('customer_name', finalName);
            }
        };

        const merchantTargets = ref([]);
        const allTargets = ref([]);
        const targetForm = ref({ targetPrice: '', weight: '' });

        const openTargetModal = async () => {
            currentLockClockTick.value = Date.now();
            if (!isMerchantLockOpen.value) {
                const info = getLockClosedAlertInfo('ตั้งเป้าราคา');
                await showAppModal('alert', info.title, info.message);
                return;
            }
            let defaultPrice = 40000;
            if (jkRealtimeGoldBuy && jkRealtimeGoldBuy.value) {
                const buyStr = String(jkRealtimeGoldBuy.value).replace(/,/g, '');
                defaultPrice = Number(buyStr);
            }
            targetForm.value = {
                targetPrice: defaultPrice,
                weight: 1
            };
            showTargetModal.value = true;
        };

        const loadTargets = async () => {
            if (!isLoggedIn.value) return;
            if (isAdmin.value || isEmployee.value) {
                const { data } = await supabase.from('gold_targets').select('*').order('created_at', { ascending: false });
                if (data) {
                    allTargets.value = data;
                }
            }
            if (isMerchant.value) {
                const { data } = await supabase.from('gold_targets').select('*').eq('merchant_email', user.value.email).order('created_at', { ascending: false });
                if (data) {
                    merchantTargets.value = data;
                }
            }
        };

        const saveTarget = async () => {
            await loadMerchantLockSchedule();
            currentLockClockTick.value = Date.now();
            if (!isMerchantLockOpen.value) {
                showTargetModal.value = false;
                const info = getLockClosedAlertInfo('ตั้งเป้าราคา');
                await showAppModal('alert', info.title, info.message);
                return;
            }
            if (!targetForm.value.targetPrice || !targetForm.value.weight) {
                await showAppModal('error', 'ข้อมูลไม่ครบ', 'กรุณากรอกราคาเป้าหมายและน้ำหนักให้ครบถ้วน');
                return;
            }
            if (targetForm.value.weight <= 0) {
                await showAppModal('error', 'ข้อมูลไม่ถูกต้อง', 'น้ำหนักต้องมากกว่า 0');
                return;
            }

            const merchantName = user.value.user_metadata?.full_name || merchantEmailMappings.value[user.value.email] || user.value.email;

            const { error } = await supabase.from('gold_targets').insert([{
                merchant_email: user.value.email,
                merchant_name: merchantName,
                target_price: parseFloat(targetForm.value.targetPrice),
                weight_baht: parseFloat(targetForm.value.weight),
                type: 'buy',
                status: 'active'
            }]);

            if (error) {
                await showAppModal('error', 'ข้อผิดพลาด', 'ไม่สามารถบันทึกเป้าหมายได้: ' + error.message);
            } else {
                const totalAmount = parseFloat(targetForm.value.targetPrice) * parseFloat(targetForm.value.weight);
                const msg = `🎯 พ่อค้า ${merchantName} ตั้งเป้าราคา\nเป้าหมาย: ฿${parseFloat(targetForm.value.targetPrice).toLocaleString()}\nน้ำหนัก: ${parseFloat(targetForm.value.weight)} บาททอง\nยอดรวม: ฿${totalAmount.toLocaleString()}`;
                sendTelegramNotify(msg);

                targetForm.value.targetPrice = '';
                targetForm.value.weight = '';
                showTargetModal.value = false;
                await showAppModal('alert', 'สำเร็จ', 'ตั้งเป้าราคาเรียบร้อยแล้ว');
                loadTargets();
            }
        };

        const cancelTarget = async (id) => {
            if (confirm('ต้องการยกเลิกการตั้งเป้าราคานี้ใช่หรือไม่?')) {
                const { error } = await supabase.from('gold_targets').update({ status: 'cancelled' }).eq('id', id);
                if (error) {
                    await showAppModal('error', 'ข้อผิดพลาด', 'ไม่สามารถยกเลิกเป้าหมายได้');
                } else {
                    loadTargets();
                }
            }
        };

        const syncMerchantRealtimePolling = () => {
            stopJkRealtimeTimers();
            if (!isMerchant.value || currentTab.value !== 'realtime_price') return;
            if (!lockScheduleLoaded.value) return;

            if (isMerchantLockOpen.value) {
                fetchJkRealtimePrices();
                jkPriceInterval = setInterval(fetchJkRealtimePrices, 3000);
            } else {
                clearJkRealtimePrices();
                // While closed, do NOT fetch realtime gold prices; only check schedule every 30s
                jkScheduleCheckInterval = setInterval(async () => {
                    await loadMerchantLockSchedule();
                    currentLockClockTick.value = Date.now();
                }, 30000);
            }
        };

        watch([isMerchantLockOpen, currentTab, isMerchant, lockScheduleLoaded], () => {
            syncMerchantRealtimePolling();
        });

        watch(currentTab, async (newTab) => {
            stopJkRealtimeTimers();
            if (newTab === 'realtime_price' && isMerchant.value) {
                selectedMerchantLocks.value = [];
                loadLocks();
                loadTargets();
                await loadMerchantLockSchedule();
                currentLockClockTick.value = Date.now();
                syncMerchantRealtimePolling();
            }
            if (newTab === 'price_locks' && (isAdmin.value || isEmployee.value)) {
                selectedAdminLocks.value = [];
                loadLocks();
                loadTargets();
                loadMerchantLockSchedule();
            }
            if (newTab === 'settings' && (isAdmin.value || isEmployee.value)) {
                loadMerchantLockSchedule();
            }
            if (newTab === 'calculator' && (isAdmin.value || isEmployee.value)) {
                loadPendingLocks();
            }
        });

        // Prices & Chart
        const goldPriceAsk = ref(0);
        const goldPriceBid = ref(0);
        const goldPrice = ref(0); // Using Bar Buy as calculation base
        const goldOrnBuy = ref(0);
        const goldOrnSell = ref(0);
        const goldPriceMeta = ref({ date_th: '', time_th: '', round: '' });

        const silverPriceSell = ref(0);
        const silverPriceBuy = ref(0);
        const silverPriceSpot = ref(0);
        const silverPriceExchange = ref(0);
        const silverPrice = ref(0); // Reference for calc

        const priceTrendGold = ref(0);
        const priceTrendSilver = ref(0);
        const silverDeduction = ref(13); // Default 13%
        const useSilverDeduction = ref(true); // Default enabled
        const silverPremiumAmountVip = ref(0);
        const silverPremiumAmountVvip = ref(0);
        const silverPremiumAmountNetwork = ref(0);

        const networkGoldPremiumAmount_25_49 = ref(0);
        const networkGoldPremiumPercent_25_49 = ref(0);
        const networkGoldPremiumAmount_50_100 = ref(0);
        const networkGoldPremiumPercent_50_100 = ref(0);

        const silverPremiumAmountNetworkVip = ref(0);
        const networkVipGoldPremiumAmount_25_49 = ref(0);
        const networkVipGoldPremiumPercent_25_49 = ref(0);
        const merchantEmailMappings = ref({});
        const newMerchantMapping = ref({ email: '', name: '' });
        const mappingNameSuggestions = ref([]);
        let mappingSearchTimeout = null;

        watch(() => newMerchantMapping.value.name, (newVal) => {
            if (!newVal || newVal.trim() === '') {
                mappingNameSuggestions.value = [];
                return;
            }
            clearTimeout(mappingSearchTimeout);
            mappingSearchTimeout = setTimeout(async () => {
                const { data } = await supabase.from('customers')
                    .select('customer_name')
                    .ilike('customer_name', `%${newVal}%`)
                    .limit(10);
                if (data) {
                    const uniqueNames = [...new Set(data.map(d => d.customer_name).filter(Boolean))];
                    if (uniqueNames.length === 1 && uniqueNames[0] === newVal) {
                        mappingNameSuggestions.value = [];
                    } else {
                        mappingNameSuggestions.value = uniqueNames;
                    }
                }
            }, 300);
        });

        const selectMappingName = (name) => {
            newMerchantMapping.value.name = name;
            mappingNameSuggestions.value = [];
            // Prevent immediate re-trigger if needed, though the exact match check usually handles it.
        };

        const saveMerchantMappings = async (silent = false) => {
            saving.value = true;
            try {
                const { error } = await supabase.from('global_settings').upsert({
                    key: 'merchant_email_mappings',
                    value: 0,
                    value_text: JSON.stringify(merchantEmailMappings.value || {})
                }, { onConflict: 'key' });
                if (error) throw error;
                if (!silent) {
                    await showAppModal('alert', 'สำเร็จ', 'บันทึกการผูกชื่อพ่อค้าเรียบร้อยแล้ว');
                }
            } catch (err) {
                console.error('Error saving merchant mappings:', err);
                await showAppModal('error', 'ข้อผิดพลาด', 'ไม่สามารถบันทึกได้: ' + (err.message || ''));
            } finally {
                saving.value = false;
            }
        };

        const addMerchantMapping = async () => {
            const email = (newMerchantMapping.value.email || '').trim().toLowerCase();
            const name = (newMerchantMapping.value.name || '').trim();

            if (!email || !name) {
                await showAppModal('alert', 'ข้อมูลไม่ครบถ้วน', 'กรุณากรอกทั้งอีเมลและชื่อพ่อค้า');
                return;
            }

            if (!email.includes('@') || !email.includes('.')) {
                await showAppModal('alert', 'อีเมลไม่ถูกต้อง', 'กรุณาระบุรูปแบบอีเมลให้ถูกต้อง (เช่น merchant@krittrade.com)');
                return;
            }

            merchantEmailMappings.value = {
                ...merchantEmailMappings.value,
                [email]: name
            };
            newMerchantMapping.value = { email: '', name: '' };
            mappingNameSuggestions.value = [];

            await saveMerchantMappings(false);
        };

        const removeMerchantMapping = async (email) => {
            const confirmed = await showAppModal('confirm', 'ยืนยันการลบ', `คุณต้องการยกเลิกการผูกอีเมล "${email}" ใช่หรือไม่?`);
            if (!confirmed) return;

            const newMap = { ...merchantEmailMappings.value };
            delete newMap[email];
            merchantEmailMappings.value = newMap;

            await saveMerchantMappings(false);
        };
        const networkVipGoldPremiumAmount_50_100 = ref(0);
        const networkVipGoldPremiumPercent_50_100 = ref(0);
        const silverPremiumAmountNetworkVvip = ref(0);
        const networkVvipGoldPremiumAmount_25_49 = ref(0);
        const networkVvipGoldPremiumPercent_25_49 = ref(0);
        const networkVvipGoldPremiumAmount_50_100 = ref(0);
        const networkVvipGoldPremiumPercent_50_100 = ref(0);
        const manualSilverPrice = ref(0);
        const useManualSilverPrice = ref(false);
        const employeeLastSilverUpdate = ref(null);

        // Attendance State
        const lateDeductionRate = ref(1);

        // Notification State (Telegram)
        const telegramBotToken = ref('8915365709:AAGzgbId-uku0yJomcppOSrInA2H_6ct-ao');
        const telegramChatId = ref('');
        const testingTelegram = ref(false);
        const detectingTelegramChat = ref(false);

        const attendanceData = ref({ idCard: '', name: '', photo: '' });
        const attendanceLoading = ref(false);
        const submittingAttendance = ref(false);
        const todayAttendance = ref([]);
        const loadingAttendanceList = ref(false);
        const attendanceFilterMode = ref('today'); // 'today', 'yesterday', 'week', 'month', 'range', 'all'
        const attendanceStartDate = ref(new Date().toLocaleDateString('en-CA'));
        const attendanceEndDate = ref(new Date().toLocaleDateString('en-CA'));
        const expenseFilterMode = ref('5'); // Default filter 5 รายการล่าสุด
        const expenseRequests = ref([]);
        const expenseReason = ref('');
        const expenseBreakdownForm = ref({ b1000: '', b500: '', b100: '', b50: '', b20: '', c10: '', c5: '', c1: '' });
        const expenseAmount = computed(() => {
            return (expenseBreakdownForm.value.b1000 || 0) * 1000 + (expenseBreakdownForm.value.b500 || 0) * 500 +
                (expenseBreakdownForm.value.b100 || 0) * 100 + (expenseBreakdownForm.value.b50 || 0) * 50 +
                (expenseBreakdownForm.value.b20 || 0) * 20 + (expenseBreakdownForm.value.c10 || 0) * 10 +
                (expenseBreakdownForm.value.c5 || 0) * 5 + (expenseBreakdownForm.value.c1 || 0) * 1;
        });
        const loadingExpenseRequests = ref(false);
        const submittingExpense = ref(false);
        const showExpenseRequestModal = ref(false);
        const showApproveExpenseModal = ref(false);
        const selectedExpense = ref(null);
        const expenseApproveForm = ref({ b1000: '', b500: '', b100: '', b50: '', b20: '', c10: '', c5: '', c1: '' });
        const expenseApproveTotal = computed(() => {
            return (expenseApproveForm.value.b1000 || 0) * 1000 + (expenseApproveForm.value.b500 || 0) * 500 +
                (expenseApproveForm.value.b100 || 0) * 100 + (expenseApproveForm.value.b50 || 0) * 50 +
                (expenseApproveForm.value.b20 || 0) * 20 + (expenseApproveForm.value.c10 || 0) * 10 +
                (expenseApproveForm.value.c5 || 0) * 5 + (expenseApproveForm.value.c1 || 0) * 1;
        });
        const savingExpenseApprove = ref(false);

        const attendanceSearchQuery = ref('');
        const attendanceSummaryMonth = ref(new Date().toISOString().substring(0, 7)); // YYYY-MM
        const attendanceSummary = ref([]);
        const loadingAttendanceSummary = ref(false);

        const isSilverPriceSetToday = computed(() => {
            const todayStr = new Date().toLocaleDateString('en-CA'); // format: YYYY-MM-DD
            const todayNum = parseInt(todayStr.replace(/-/g, ''));
            return Number(employeeLastSilverUpdate.value) === todayNum;
        });
        const customerSearchQuery = ref('');

        const adminCustomerSearchResults = ref([]);
        const customerSearchAttempted = ref(false);
        const premiumCustomersList = ref([]);
        const hasVIP = computed(() => premiumCustomersList.value.some(c => c.tier === 'vip'));
        const hasVVIP = computed(() => premiumCustomersList.value.some(c => c.tier === 'vvip'));
        const hasNetwork = computed(() => premiumCustomersList.value.some(c => c.tier === 'network'));
        const hasNetworkVIP = computed(() => premiumCustomersList.value.some(c => c.tier === 'network_vip'));
        const hasNetworkVVIP = computed(() => premiumCustomersList.value.some(c => c.tier === 'network_vvip'));
        let priceChart = null;

        // Drawer Balance
        const drawerBalance = ref({
            b1000: 0, b500: 0, b100: 0, b50: 0, b20: 0,
            c10: 0, c5: 0, c1: 0
        });
        const savingDrawer = ref(false);
        const drawerLogs = ref([]);
        const loadingDrawerLogs = ref(false);
        const showDrawerLogsModal = ref(false);

        // Top Up Modal State
        const showTopUpModal = ref(false);
        const savingTopUp = ref(false);
        const topUpForm = ref({
            b1000: '', b500: '', b100: '', b50: '', b20: '',
            c10: '', c5: '', c1: ''
        });

        const topUpTotal = computed(() => {
            return (topUpForm.value.b1000 * 1000) +
                (topUpForm.value.b500 * 500) +
                (topUpForm.value.b100 * 100) +
                (topUpForm.value.b50 * 50) +
                (topUpForm.value.b20 * 20) +
                (topUpForm.value.c10 * 10) +
                (topUpForm.value.c5 * 5) +
                (topUpForm.value.c1 * 1);
        });

        const drawerTotal = computed(() => {
            return (drawerBalance.value.b1000 * 1000) +
                (drawerBalance.value.b500 * 500) +
                (drawerBalance.value.b100 * 100) +
                (drawerBalance.value.b50 * 50) +
                (drawerBalance.value.b20 * 20) +
                (drawerBalance.value.c10 * 10) +
                (drawerBalance.value.c5 * 5) +
                (drawerBalance.value.c1 * 1);
        });

        const loadDrawerLogs = async () => {
            loadingDrawerLogs.value = true;
            try {
                const { data, error } = await supabase.from('drawer_logs').select('*').order('created_at', { ascending: false }).limit(100);
                if (error) throw error;
                drawerLogs.value = data || [];
            } catch (err) {
                console.error("Error loading drawer logs:", err);
            } finally {
                loadingDrawerLogs.value = false;
            }
        };

        const openDrawerLogsModal = () => {
            showDrawerLogsModal.value = true;
            loadDrawerLogs();
        };

        const getDrawerTotalFromObj = (obj) => {
            if (!obj) return 0;
            return (obj.b1000 || 0) * 1000 +
                (obj.b500 || 0) * 500 +
                (obj.b100 || 0) * 100 +
                (obj.b50 || 0) * 50 +
                (obj.b20 || 0) * 20 +
                (obj.c10 || 0) * 10 +
                (obj.c5 || 0) * 5 +
                (obj.c1 || 0) * 1;
        };

        const getDrawerDiff = (oldB, newB) => {
            if (!oldB || !newB) return [];
            const diffs = [];
            const keys = { b1000: 'แบงค์ 1,000', b500: 'แบงค์ 500', b100: 'แบงค์ 100', b50: 'แบงค์ 50', b20: 'แบงค์ 20', c10: 'เหรียญ 10', c5: 'เหรียญ 5', c1: 'เหรียญ 1' };
            for (const [k, label] of Object.entries(keys)) {
                const diff = (newB[k] || 0) - (oldB[k] || 0);
                if (diff !== 0) {
                    diffs.push({ label, diff, absDiff: Math.abs(diff) });
                }
            }
            return diffs;
        };

        const getDrawerBreakdown = (obj) => {
            if (!obj) return [];
            const keys = { b1000: 'แบงค์ 1,000', b500: 'แบงค์ 500', b100: 'แบงค์ 100', b50: 'แบงค์ 50', b20: 'แบงค์ 20', c10: 'เหรียญ 10', c5: 'เหรียญ 5', c1: 'เหรียญ 1' };
            const breakdown = [];
            for (const [k, label] of Object.entries(keys)) {
                if (obj[k] > 0) {
                    breakdown.push({ label, count: obj[k] });
                }
            }
            return breakdown;
        };

        const loadDrawerBalance = async () => {
            try {
                const { data, error } = await supabase.from('drawer_balance').select('*').eq('id', 1).maybeSingle();
                if (data && !error) {
                    drawerBalance.value = {
                        b1000: data.b1000 || 0,
                        b500: data.b500 || 0,
                        b100: data.b100 || 0,
                        b50: data.b50 || 0,
                        b20: data.b20 || 0,
                        c10: data.c10 || 0,
                        c5: data.c5 || 0,
                        c1: data.c1 || 0
                    };
                }
            } catch (err) {
                console.error("Error loading drawer balance:", err);
            }
        };

        // Custom Global Modal System
        const appModal = ref({ show: false, type: 'alert', title: '', message: '', fields: [], resolveFn: null, confirmText: 'ตกลง', cancelText: 'ยกเลิก' });

        const showAppModal = (type, title, message, fields = [], confirmText = 'ตกลง', cancelText = 'ยกเลิก') => {
            return new Promise((resolve) => {
                appModal.value = {
                    show: true,
                    type,
                    title,
                    message,
                    fields: fields.map(f => ({ ...f, value: f.defaultValue || '' })),
                    resolveFn: resolve,
                    confirmText,
                    cancelText
                };
            });
        };

        const resolveModal = (confirmResult) => {
            appModal.value.show = false;
            if (appModal.value.resolveFn) {
                if (appModal.value.type === 'prompt' && confirmResult) {
                    const result = appModal.value.fields.length === 1 ? appModal.value.fields[0].value : appModal.value.fields.map(f => f.value);
                    appModal.value.resolveFn(result);
                } else {
                    appModal.value.resolveFn(confirmResult);
                }
            }
        };

        const logDrawerAction = async (action, amount, oldBalanceObj, newBalanceObj, referenceId = null) => {
            try {
                // Ensure no unneeded properties are saved to jsonb
                const cleanOld = oldBalanceObj ? { ...oldBalanceObj } : null;
                const cleanNew = newBalanceObj ? { ...newBalanceObj } : null;
                if (cleanOld) { delete cleanOld.id; delete cleanOld.updated_at; }
                if (cleanNew) { delete cleanNew.id; delete cleanNew.updated_at; }

                await supabase.from('drawer_logs').insert([{
                    action: action,
                    amount: amount,
                    old_balance: cleanOld,
                    new_balance: cleanNew,
                    reference_id: referenceId
                }]);
            } catch (err) {
                console.error("Error logging drawer action:", err);
            }
        };

        const saveDrawerBalance = async () => {
            if (!isAdmin.value) return;
            savingDrawer.value = true;
            try {
                const { data: oldData } = await supabase.from('drawer_balance').select('*').eq('id', 1).single();
                const oldBalance = oldData ? { ...oldData } : null;
                const newBalance = { ...drawerBalance.value };

                let oldTotal = 0;
                if (oldBalance) {
                    oldTotal = (oldBalance.b1000 || 0) * 1000 + (oldBalance.b500 || 0) * 500 + (oldBalance.b100 || 0) * 100 + (oldBalance.b50 || 0) * 50 + (oldBalance.b20 || 0) * 20 + (oldBalance.c10 || 0) * 10 + (oldBalance.c5 || 0) * 5 + (oldBalance.c1 || 0) * 1;
                }
                const newTotal = (newBalance.b1000 || 0) * 1000 + (newBalance.b500 || 0) * 500 + (newBalance.b100 || 0) * 100 + (newBalance.b50 || 0) * 50 + (newBalance.b20 || 0) * 20 + (newBalance.c10 || 0) * 10 + (newBalance.c5 || 0) * 5 + (newBalance.c1 || 0) * 1;
                const diffAmount = newTotal - oldTotal;

                const { error } = await supabase.from('drawer_balance').update({
                    b1000: newBalance.b1000,
                    b500: newBalance.b500,
                    b100: newBalance.b100,
                    b50: newBalance.b50,
                    b20: newBalance.b20,
                    c10: newBalance.c10,
                    c5: newBalance.c5,
                    c1: newBalance.c1,
                    updated_at: new Date().toISOString()
                }).eq('id', 1);

                if (error) throw error;

                await logDrawerAction('MANUAL_UPDATE', diffAmount, oldBalance, newBalance);

                await showAppModal('alert', 'สำเร็จ', 'บันทึกยอดเงินในลิ้นชักเรียบร้อยแล้ว');
            } catch (err) {
                console.error("Error saving drawer balance:", err);
                await showAppModal('alert', 'เกิดข้อผิดพลาด', 'เกิดข้อผิดพลาดในการบันทึก: ' + err.message);
            } finally {
                savingDrawer.value = false;
            }
        };



        const showWithdrawModal = ref(false);
        const savingWithdraw = ref(false);
        const withdrawForm = ref({ b1000: '', b500: '', b100: '', b50: '', b20: '', c10: '', c5: '', c1: '' });
        const withdrawTotal = computed(() => {
            return (withdrawForm.value.b1000 || 0) * 1000 + (withdrawForm.value.b500 || 0) * 500 +
                (withdrawForm.value.b100 || 0) * 100 + (withdrawForm.value.b50 || 0) * 50 +
                (withdrawForm.value.b20 || 0) * 20 + (withdrawForm.value.c10 || 0) * 10 +
                (withdrawForm.value.c5 || 0) * 5 + (withdrawForm.value.c1 || 0) * 1;
        });

        const openTopUpModal = () => {
            topUpForm.value = { b1000: '', b500: '', b100: '', b50: '', b20: '', c10: '', c5: '', c1: '' };
            showTopUpModal.value = true;
        };

        const openWithdrawModal = () => {
            withdrawForm.value = { b1000: '', b500: '', b100: '', b50: '', b20: '', c10: '', c5: '', c1: '' };
            showWithdrawModal.value = true;
        };

        const confirmTopUp = async () => {
            if (!isAdmin.value && !isEmployee.value) return;
            if (topUpTotal.value <= 0) {
                await showAppModal('alert', 'ไม่สามารถเติมเงินได้', 'กรุณาระบุจำนวนเงินที่ต้องการเติม');
                return;
            }

            savingTopUp.value = true;
            try {
                const { data: oldData } = await supabase.from('drawer_balance').select('*').eq('id', 1).single();
                const oldBalance = oldData ? { ...oldData } : null;

                const newBalance = {
                    b1000: (oldBalance?.b1000 || 0) + (topUpForm.value.b1000 || 0),
                    b500: (oldBalance?.b500 || 0) + (topUpForm.value.b500 || 0),
                    b100: (oldBalance?.b100 || 0) + (topUpForm.value.b100 || 0),
                    b50: (oldBalance?.b50 || 0) + (topUpForm.value.b50 || 0),
                    b20: (oldBalance?.b20 || 0) + (topUpForm.value.b20 || 0),
                    c10: (oldBalance?.c10 || 0) + (topUpForm.value.c10 || 0),
                    c5: (oldBalance?.c5 || 0) + (topUpForm.value.c5 || 0),
                    c1: (oldBalance?.c1 || 0) + (topUpForm.value.c1 || 0)
                };

                const { error } = await supabase.from('drawer_balance').update({
                    ...newBalance,
                    updated_at: new Date().toISOString()
                }).eq('id', 1);

                if (error) throw error;

                drawerBalance.value = newBalance;

                await logDrawerAction('TOP_UP', topUpTotal.value, oldBalance, newBalance);

                showTopUpModal.value = false;
                await showAppModal('alert', 'สำเร็จ', `เติมเงินเข้าลิ้นชัก ${formatCurrency(topUpTotal.value)} บาท เรียบร้อยแล้ว`);
            } catch (err) {
                console.error("Error topping up drawer:", err);
                await showAppModal('alert', 'เกิดข้อผิดพลาด', 'เกิดข้อผิดพลาดในการเติมเงิน: ' + err.message);
            } finally {
                savingTopUp.value = false;
            }
        };

        const confirmWithdraw = async () => {
            if (!isAdmin.value) return;
            if (withdrawTotal.value <= 0) {
                await showAppModal('alert', 'ไม่สามารถนำเงินออกได้', 'กรุณาระบุจำนวนเงินที่ต้องการนำออก');
                return;
            }

            savingWithdraw.value = true;
            try {
                const { data: oldData } = await supabase.from('drawer_balance').select('*').eq('id', 1).single();
                const oldBalance = oldData ? { ...oldData } : null;

                if (!oldBalance) throw new Error("ไม่พบข้อมูลลิ้นชักเงิน");

                const newBalance = {
                    b1000: (oldBalance.b1000 || 0) - (withdrawForm.value.b1000 || 0),
                    b500: (oldBalance.b500 || 0) - (withdrawForm.value.b500 || 0),
                    b100: (oldBalance.b100 || 0) - (withdrawForm.value.b100 || 0),
                    b50: (oldBalance.b50 || 0) - (withdrawForm.value.b50 || 0),
                    b20: (oldBalance.b20 || 0) - (withdrawForm.value.b20 || 0),
                    c10: (oldBalance.c10 || 0) - (withdrawForm.value.c10 || 0),
                    c5: (oldBalance.c5 || 0) - (withdrawForm.value.c5 || 0),
                    c1: (oldBalance.c1 || 0) - (withdrawForm.value.c1 || 0)
                };

                // Check for negative balances
                for (const key of Object.keys(newBalance)) {
                    if (newBalance[key] < 0) {
                        throw new Error(`จำนวนเงินคงเหลือในลิ้นชักไม่เพียงพอสำหรับประเภท ${key.replace('b', 'แบงค์ ').replace('c', 'เหรียญ ')}`);
                    }
                }

                const { error } = await supabase.from('drawer_balance').update({
                    ...newBalance,
                    updated_at: new Date().toISOString()
                }).eq('id', 1);

                if (error) throw error;

                drawerBalance.value = newBalance;

                // Note: diff amount is negative for deduction
                await logDrawerAction('WITHDRAW', -withdrawTotal.value, oldBalance, newBalance);

                showWithdrawModal.value = false;
                await showAppModal('alert', 'สำเร็จ', `นำเงินออกจากลิ้นชัก ${formatCurrency(withdrawTotal.value)} บาท เรียบร้อยแล้ว`);
            } catch (err) {
                console.error("Error withdrawing from drawer:", err);
                await showAppModal('alert', 'เกิดข้อผิดพลาด', 'เกิดข้อผิดพลาดในการนำเงินออก: ' + err.message);
            } finally {
                savingWithdraw.value = false;
            }
        };

        const fetchExpenseRequests = async () => {
            loadingExpenseRequests.value = true;
            try {
                let query = supabase
                    .from('expense_requests')
                    .select('*')
                    .order('created_at', { ascending: false });

                if (expenseFilterMode.value !== 'all') {
                    const limitCount = parseInt(expenseFilterMode.value, 10) || 5;
                    query = query.limit(limitCount);
                } else {
                    query = query.limit(100);
                }

                const { data, error } = await query;
                if (error) throw error;
                expenseRequests.value = data || [];
            } catch (err) {
                console.error("Error fetching expenses:", err);
            } finally {
                loadingExpenseRequests.value = false;
            }
        };

        const submitExpenseRequest = async () => {
            if (!expenseReason.value || !expenseAmount.value || expenseAmount.value <= 0) {
                await showAppModal('alert', 'ข้อมูลไม่ครบ', 'กรุณาระบุเหตุผลและจำนวนเงินให้ถูกต้อง');
                return;
            }
            submittingExpense.value = true;
            try {
                const reqName = user.value && user.value.email ? user.value.email.split('@')[0] : 'พนักงาน';
                const { error } = await supabase.from('expense_requests').insert([{
                    reason: expenseReason.value,
                    amount: expenseAmount.value,
                    breakdown: expenseBreakdownForm.value,
                    requested_by: reqName,
                    status: 'pending'
                }]);
                if (error) throw error;

                await fetchExpenseRequests();

                let notifyMsg = `🔔 ขออนุมัติเบิกค่าใช้จ่าย\n`;
                notifyMsg += `👤 ผู้เบิก: ${reqName}\n`;
                notifyMsg += `💸 จำนวนเงิน: ${formatCurrency(expenseAmount.value)} บาท\n`;
                notifyMsg += `📝 เหตุผล: ${expenseReason.value}`;
                sendAppNotification(notifyMsg);

                await showAppModal('alert', 'สำเร็จ', 'ส่งคำขอเบิกเงินเรียบร้อยแล้ว รอผู้ดูแลระบบอนุมัติ');
                expenseReason.value = '';
                expenseBreakdownForm.value = { b1000: '', b500: '', b100: '', b50: '', b20: '', c10: '', c5: '', c1: '' };
                showExpenseRequestModal.value = false;
            } catch (err) {
                console.error(err);
                await showAppModal('alert', 'เกิดข้อผิดพลาด', 'ไม่สามารถส่งคำขอเบิกเงินได้: ' + err.message);
            } finally {
                submittingExpense.value = false;
            }
        };

        const openExpenseApproveModal = (expense) => {
            selectedExpense.value = expense;
            expenseApproveForm.value = expense.breakdown ? { ...expense.breakdown } : { b1000: '', b500: '', b100: '', b50: '', b20: '', c10: '', c5: '', c1: '' };
            showApproveExpenseModal.value = true;
        };

        const confirmExpenseApproval = async () => {
            if (expenseApproveTotal.value !== Number(selectedExpense.value.amount)) {
                await showAppModal('alert', 'ยอดเงินไม่ตรงกัน', `กรุณาระบุจำนวนแบงค์ให้รวมกันได้ตรงกับยอดเบิก (${formatCurrency(selectedExpense.value.amount)} บาท)`);
                return;
            }

            savingExpenseApprove.value = true;
            try {
                await loadDrawerBalance();
                const oldBalance = { ...drawerBalance.value };

                const newBalance = {
                    b1000: (oldBalance.b1000 || 0) - (expenseApproveForm.value.b1000 || 0),
                    b500: (oldBalance.b500 || 0) - (expenseApproveForm.value.b500 || 0),
                    b100: (oldBalance.b100 || 0) - (expenseApproveForm.value.b100 || 0),
                    b50: (oldBalance.b50 || 0) - (expenseApproveForm.value.b50 || 0),
                    b20: (oldBalance.b20 || 0) - (expenseApproveForm.value.b20 || 0),
                    c10: (oldBalance.c10 || 0) - (expenseApproveForm.value.c10 || 0),
                    c5: (oldBalance.c5 || 0) - (expenseApproveForm.value.c5 || 0),
                    c1: (oldBalance.c1 || 0) - (expenseApproveForm.value.c1 || 0)
                };

                for (const [key, val] of Object.entries(newBalance)) {
                    if (val < 0) {
                        throw new Error(`จำนวนเงินคงเหลือในลิ้นชักไม่เพียงพอสำหรับประเภท ${key.replace('b', 'แบงค์ ').replace('c', 'เหรียญ ')}`);
                    }
                }

                const adminName = user.value && user.value.email ? user.value.email.split('@')[0] : 'admin';

                const { error: updateError } = await supabase.from('expense_requests').update({
                    status: 'approved',
                    approved_by: adminName,
                    updated_at: new Date().toISOString()
                }).eq('id', selectedExpense.value.id);
                if (updateError) throw updateError;

                const { error: drawerError } = await supabase.from('drawer_balance').update({
                    ...newBalance,
                    updated_at: new Date().toISOString()
                }).eq('id', 1);

                if (drawerError) {
                    await supabase.from('expense_requests').update({ status: 'pending' }).eq('id', selectedExpense.value.id);
                    throw drawerError;
                }

                drawerBalance.value = newBalance;

                await logDrawerAction('WITHDRAW', -expenseApproveTotal.value, oldBalance, newBalance, `อนุมัติเบิกเงิน: ${selectedExpense.value.reason}`);

                showApproveExpenseModal.value = false;
                await fetchExpenseRequests();
                await showAppModal('alert', 'สำเร็จ', `อนุมัติเบิกค่าใช้จ่ายและตัดลิ้นชักเรียบร้อยแล้ว`);
            } catch (err) {
                console.error("Error approving expense:", err);
                await showAppModal('alert', 'เกิดข้อผิดพลาด', err.message);
            } finally {
                savingExpenseApprove.value = false;
            }
        };

        const rejectExpenseRequest = async (expense) => {
            if (await showAppModal('confirm', 'ปฏิเสธคำขอ', `คุณต้องการไม่อนุมัติคำขอเบิกเงิน "${expense.reason}" จำนวน ${formatCurrency(expense.amount)} บาท ใช่หรือไม่?`)) {
                try {
                    const adminName = user.value && user.value.email ? user.value.email.split('@')[0] : 'admin';
                    const { error } = await supabase.from('expense_requests').update({
                        status: 'rejected',
                        approved_by: adminName,
                        updated_at: new Date().toISOString()
                    }).eq('id', expense.id);

                    if (error) throw error;
                    await fetchExpenseRequests();
                } catch (err) {
                    console.error("Error rejecting expense:", err);
                    await showAppModal('alert', 'เกิดข้อผิดพลาด', 'ไม่สามารถปฏิเสธคำขอได้: ' + err.message);
                }
            }
        };

        const deductDrawerBalance = async (totalAmount, transactionId = null) => {
            let amount = Math.ceil(totalAmount);
            if (amount <= 0) return null;

            // Reload fresh balance before deduction
            await loadDrawerBalance();
            const oldBalance = { ...drawerBalance.value };

            // Greedy deduction
            const denoms = [
                { key: 'b1000', val: 1000 },
                { key: 'b500', val: 500 },
                { key: 'b100', val: 100 },
                { key: 'b50', val: 50 },
                { key: 'b20', val: 20 },
                { key: 'c10', val: 10 },
                { key: 'c5', val: 5 },
                { key: 'c1', val: 1 }
            ];

            const newBalance = { ...drawerBalance.value };
            let amountDeducted = 0;

            for (const d of denoms) {
                if (amount >= d.val && newBalance[d.key] > 0) {
                    const needed = Math.floor(amount / d.val);
                    const take = Math.min(needed, newBalance[d.key]);
                    newBalance[d.key] -= take;
                    amount -= (take * d.val);
                    amountDeducted += (take * d.val);
                }
            }

            // Update DB with new balance
            try {
                const { error } = await supabase.from('drawer_balance').update({
                    b1000: newBalance.b1000,
                    b500: newBalance.b500,
                    b100: newBalance.b100,
                    b50: newBalance.b50,
                    b20: newBalance.b20,
                    c10: newBalance.c10,
                    c5: newBalance.c5,
                    c1: newBalance.c1,
                    updated_at: new Date().toISOString()
                }).eq('id', 1);

                if (!error) {
                    drawerBalance.value = newBalance;
                    await logDrawerAction('TRANSACTION_DEDUCT', -amountDeducted, oldBalance, newBalance, transactionId);
                }
            } catch (err) {
                console.error("Exception deducting drawer balance:", err);
            }
            return oldBalance;
        };

        const DENOMINATIONS = [
            { label: 'แบงก์ 1,000', key: 'b1000', val: 1000 },
            { label: 'แบงก์ 500', key: 'b500', val: 500 },
            { label: 'แบงก์ 100', key: 'b100', val: 100 },
            { label: 'แบงก์ 50', key: 'b50', val: 50 },
            { label: 'แบงก์ 20', key: 'b20', val: 20 },
            { label: 'เหรียญ 10', key: 'c10', val: 10 },
            { label: 'เหรียญ 5', key: 'c5', val: 5 },
            { label: 'เหรียญ 1', key: 'c1', val: 1 }
        ];

        const findBillDeductionLog = async (transactionIds, billCreatedAt = null, cashAmount = null) => {
            try {
                const idList = (Array.isArray(transactionIds) ? transactionIds : [transactionIds]).filter(Boolean);

                // 1. Primary lookup: Match reference_id in transaction IDs
                if (idList.length > 0) {
                    const { data: logs, error } = await supabase
                        .from('drawer_logs')
                        .select('*')
                        .in('reference_id', idList)
                        .lte('amount', 0)
                        .order('created_at', { ascending: false });

                    if (!error && logs && logs.length > 0) {
                        if (cashAmount !== null && cashAmount > 0) {
                            const target = Math.ceil(cashAmount);
                            const matched = logs.find(l => Math.abs(Number(l.amount)) === target);
                            if (matched) return matched;
                        }
                        return logs[0];
                    }
                }

                // 2. Secondary lookup: Match by timestamp proximity (+/- 90s) & exact cash amount
                if (billCreatedAt && cashAmount !== null && cashAmount > 0) {
                    const target = Math.ceil(cashAmount);
                    const billTime = new Date(billCreatedAt).getTime();
                    if (!isNaN(billTime)) {
                        const timeStart = new Date(billTime - 90000).toISOString();
                        const timeEnd = new Date(billTime + 90000).toISOString();
                        const { data: timeLogs, error: timeErr } = await supabase
                            .from('drawer_logs')
                            .select('*')
                            .eq('action', 'TRANSACTION_DEDUCT')
                            .gte('created_at', timeStart)
                            .lte('created_at', timeEnd)
                            .order('created_at', { ascending: false });

                        if (!timeErr && timeLogs && timeLogs.length > 0) {
                            const matched = timeLogs.find(l => Math.abs(Number(l.amount)) === target);
                            if (matched) return matched;
                            return timeLogs[0];
                        }
                    }
                }
            } catch (err) {
                console.error("Error looking up drawer deduction log:", err);
            }
            return null;
        };

        const extractBanknotesFromLog = (log) => {
            if (!log || !log.old_balance || !log.new_balance) return null;

            const breakdown = [];
            const toRestore = {};
            let totalAmount = 0;

            for (const d of DENOMINATIONS) {
                const diff = (Number(log.old_balance[d.key]) || 0) - (Number(log.new_balance[d.key]) || 0);
                if (diff > 0) {
                    toRestore[d.key] = diff;
                    totalAmount += (diff * d.val);
                    breakdown.push({
                        label: d.label,
                        key: d.key,
                        val: d.val,
                        count: diff
                    });
                } else {
                    toRestore[d.key] = 0;
                }
            }

            if (breakdown.length === 0) return null;
            return { breakdown, toRestore, totalAmount, log };
        };

        const restoreDrawerBalance = async (totalAmount, transactionIdOrIds = null, exactToRestore = null) => {
            let amount = Math.ceil(totalAmount);
            if (amount <= 0) return;

            // Reload fresh balance before adding
            await loadDrawerBalance();
            const oldBalance = { ...drawerBalance.value };
            const newBalance = { ...drawerBalance.value };
            let amountRestored = 0;
            let exactRestoreDone = false;

            // 1. If exactToRestore mapping is directly provided
            if (exactToRestore && typeof exactToRestore === 'object') {
                let checkTotal = 0;
                for (const d of DENOMINATIONS) {
                    const count = Number(exactToRestore[d.key]) || 0;
                    if (count > 0) {
                        checkTotal += (count * d.val);
                    }
                }

                if (checkTotal === amount) {
                    for (const d of DENOMINATIONS) {
                        const count = Number(exactToRestore[d.key]) || 0;
                        newBalance[d.key] = (newBalance[d.key] || 0) + count;
                    }
                    amountRestored = checkTotal;
                    amount = 0;
                    exactRestoreDone = true;
                }
            }

            // 2. If not already restored, try finding deduction log from drawer_logs using transactionIdOrIds
            if (!exactRestoreDone && transactionIdOrIds) {
                const idList = Array.isArray(transactionIdOrIds) ? transactionIdOrIds : [transactionIdOrIds];
                const log = await findBillDeductionLog(idList, null, amount);
                const extracted = extractBanknotesFromLog(log);

                if (extracted && extracted.totalAmount === amount) {
                    for (const d of DENOMINATIONS) {
                        newBalance[d.key] = (newBalance[d.key] || 0) + (extracted.toRestore[d.key] || 0);
                    }
                    amountRestored = extracted.totalAmount;
                    amount = 0;
                    exactRestoreDone = true;
                }
            }

            // 3. Fallback: Greedy addition
            if (!exactRestoreDone) {
                for (const d of DENOMINATIONS) {
                    if (amount >= d.val) {
                        const addNotes = Math.floor(amount / d.val);
                        newBalance[d.key] += addNotes;
                        amount -= (addNotes * d.val);
                        amountRestored += (addNotes * d.val);
                    }
                }
            }

            // Update DB with new balance
            try {
                const { error } = await supabase.from('drawer_balance').update({
                    b1000: newBalance.b1000,
                    b500: newBalance.b500,
                    b100: newBalance.b100,
                    b50: newBalance.b50,
                    b20: newBalance.b20,
                    c10: newBalance.c10,
                    c5: newBalance.c5,
                    c1: newBalance.c1,
                    updated_at: new Date().toISOString()
                }).eq('id', 1);

                if (!error) {
                    drawerBalance.value = newBalance;
                    const refId = Array.isArray(transactionIdOrIds) ? transactionIdOrIds[0] : transactionIdOrIds;
                    await logDrawerAction('TRANSACTION_RESTORE', amountRestored, oldBalance, newBalance, refId);
                }
            } catch (err) {
                console.error("Exception restoring drawer balance:", err);
            }
        };

        const refundDrawerLog = async (log) => {
            if (!isAdmin.value) return;

            // Only allow refunding negative amounts (money taken out)
            if (log.amount >= 0) {
                await showAppModal('alert', 'ไม่สามารถทำรายการได้', 'สามารถคืนเงินได้เฉพาะรายการที่มีการนำเงินออกเท่านั้น');
                return;
            }

            const amountToRefund = Math.abs(log.amount);
            const extracted = extractBanknotesFromLog(log);
            let detailMsg = '';
            if (extracted && extracted.breakdown.length > 0) {
                const lines = extracted.breakdown.map(b => `• ${b.label}: ${b.count} ${b.label.includes('เหรียญ') ? 'เหรียญ' : 'ใบ'}`);
                detailMsg = `\n\n💵 รายการแบงก์ที่จะคืนเข้าลิ้นชัก:\n${lines.join('\n')}`;
            }

            const confirm = await showAppModal('confirm', 'ยืนยันการคืนเงิน', `ต้องการคืนเงินจำนวน ${formatCurrency(amountToRefund)} บาท เข้าลิ้นชักใช่หรือไม่?${detailMsg}\n\n(อ้างอิงรายการ: ${log.action})`, [], 'ยืนยันคืนเงิน', 'ยกเลิก');
            if (!confirm) return;

            try {
                savingDrawer.value = true;
                await restoreDrawerBalance(amountToRefund, log.reference_id || log.id, extracted ? extracted.toRestore : null);
                await loadDrawerLogs();
                await showAppModal('alert', 'สำเร็จ', `คืนเงินจำนวน ${formatCurrency(amountToRefund)} บาท เข้าลิ้นชักเรียบร้อยแล้ว`);
            } catch (err) {
                console.error("Error refunding:", err);
                await showAppModal('alert', 'เกิดข้อผิดพลาด', 'ไม่สามารถคืนเงินได้: ' + err.message);
            } finally {
                savingDrawer.value = false;
            }
        };

        // DB Data
        const premiums = ref([
            { id: 1, range_min: 0, range_max: 29, premium_amount: 0, premium_percent: 0, premium_type: 'fixed', label: '<30%' },
            { id: 2, range_min: 30, range_max: 49, premium_amount: 0, premium_percent: 0, premium_type: 'fixed', label: '30-49%' },
            { id: 3, range_min: 50, range_max: 69, premium_amount: 0, premium_percent: 0, premium_type: 'fixed', label: '50-69%' },
            { id: 4, range_min: 70, range_max: 98, premium_amount: 0, premium_percent: 0, premium_type: 'fixed', label: '70-98%' },
            { id: 5, range_min: 99, range_max: 100, premium_amount: 0, premium_percent: 0, premium_type: 'fixed', label: '99%' }
        ]);
        const loadingPremiums = ref(false);
        const saving = ref(false);

        // Transactions & Filter
        const transactions = ref([]);
        const loadingTransactions = ref(false);
        const filter = ref({
            startDate: new Date().toLocaleDateString('en-CA'),
            startTime: '00:00',
            endDate: new Date().toLocaleDateString('en-CA'),
            endTime: '23:59',
            type: ['tong_lom', 'tong_roop', 'tong_tang', 'silver', 'redeem'],
            search: '',
            purityRange: [] // Multi-select array
        });
        const toggleGoldCategory = () => {
            const goldTypes = ['tong_lom', 'tong_roop', 'tong_tang', 'redeem'];
            const allGoldSelected = goldTypes.every(t => filter.value.type.includes(t));

            if (allGoldSelected) {
                // Remove all gold types
                filter.value.type = filter.value.type.filter(t => !goldTypes.includes(t));
            } else {
                // Add all gold types
                filter.value.type = [...new Set([...filter.value.type, ...goldTypes])];
            }
        };

        const isFilterActive = computed(() => {
            const today = new Date().toLocaleDateString('en-CA');
            return filter.value.startDate !== today ||
                filter.value.endDate !== today ||
                filter.value.startTime !== '00:00' ||
                filter.value.endTime !== '23:59' ||
                filter.value.type.length !== 5 ||
                filter.value.search !== '' ||
                filter.value.purityRange.length > 0;
        });

        const selectedTransactions = ref([]);

        const isAllSelected = computed(() => {
            return transactions.value.length > 0 && selectedTransactions.value.length === transactions.value.length;
        });

        const selectedHistoryStats = computed(() => {
            const selected = transactions.value.filter(t => selectedTransactions.value.includes(t.id));
            let totalWeight = 0;
            let totalNetPrice = 0;
            let basePriceWeightSum = 0;
            let basePriceSum = 0;

            selected.forEach(t => {
                const w = Number(t.weight) || 0;
                const net = Number(t.net_price) || 0;
                const bp = Number(t.base_price) || 0;

                totalWeight += w;
                totalNetPrice += net;
                basePriceWeightSum += w;
                basePriceSum += (bp * w);
            });

            return {
                weight: totalWeight,
                netPrice: totalNetPrice,
                avgBasePrice: basePriceWeightSum > 0 ? (basePriceSum / basePriceWeightSum) : 0
            };
        });

        const togglePurity = (range) => {
            const idx = filter.value.purityRange.indexOf(range);
            if (idx > -1) {
                filter.value.purityRange.splice(idx, 1);
            } else {
                filter.value.purityRange.push(range);
            }
        };

        const setDatePreset = (preset) => {
            const now = new Date();
            let start = new Date();
            let end = new Date();

            if (preset === 'today') {
                // Default is today/today
            } else if (preset === 'yesterday') {
                start.setDate(now.getDate() - 1);
                end.setDate(now.getDate() - 1);
            } else if (preset === 'week') {
                const day = now.getDay(); // 0 = Sun
                const diff = now.getDate() - day + (day === 0 ? -6 : 1); // Monday start
                start.setDate(diff);
                // end remains today
            } else if (preset === 'month') {
                start.setDate(1); // 1st of current month
                // end remains today
            }

            filter.value.startDate = start.toLocaleDateString('en-CA');
            filter.value.endDate = end.toLocaleDateString('en-CA');
            filter.value.startTime = '00:00';
            filter.value.endTime = '23:59';

            loadTransactions();
        };

        const toggleSelectAll = () => {
            if (isAllSelected.value) {
                selectedTransactions.value = [];
            } else {
                selectedTransactions.value = transactions.value.map(t => t.id);
            }
        };

        // Bill / Cart System
        const billItems = ref([]);
        const transferAmount = ref(0);

        // Calculator Form
        const calcForm = ref({
            type: 'tong_lom',
            createdAt: null,
            weight: null,
            percent: null,
            customerName: '',
            phone: '',
            customerTier: 'normal',
            idCard: '',
            address: '',
            idCardPhoto: '',
            expireDate: '',
            manualPrice: null,
            manualPremium: null
        });
        const isOldCustomer = ref(false);

        const resetForm = () => {
            calcForm.value.createdAt = null;
            calcForm.value.type = 'tong_lom';
            calcForm.value.weight = null;
            calcForm.value.percent = null;
            calcForm.value.customerName = '';
            calcForm.value.phone = '';
            calcForm.value.idCard = '';
            calcForm.value.address = '';
            calcForm.value.idCardPhoto = '';
            calcForm.value.expireDate = '';
            calcForm.value.manualPrice = null;
            calcForm.value.manualPremium = null;
            transferAmount.value = 0;
            clearSignature();
            isOldCustomer.value = false;
            lockedBillPrice.value = null;
            currentBillLocks.value = [];
        };

        const cancelLockBill = () => {
            currentBillLocks.value = [];
            lockedBillPrice.value = null;
            resetForm();
        };

        const normalizeMerchantNameForLockMatch = (name) => {
            if (!name) return '';
            return String(name)
                .trim()
                .toLowerCase()
                .replace(/^(?:(?:พ่อค้า|นางสาว|น\.ส\.|นาย|นาง|คุณ|ด\.ช\.|ด\.ญ\.)\s*)+/g, '')
                .replace(/\s+/g, ' ')
                .trim();
        };

        const isCustomerNameMatchingLock = (inputName, lock) => {
            const rawInput = String(inputName || '').trim().toLowerCase();
            if (rawInput.length < 2) return false;

            const normInput = normalizeMerchantNameForLockMatch(rawInput);
            if (normInput.length < 2) return false;
            const normInputNoSpace = normInput.replace(/\s+/g, '');
            const inputParts = normInput.split(' ').filter(Boolean);

            const mappedName = merchantEmailMappings.value && (
                merchantEmailMappings.value[lock.merchant_email] ||
                (lock.merchant_email && merchantEmailMappings.value[lock.merchant_email.toLowerCase()])
            );
            const candidates = [mappedName, lock.merchant_name, lock.merchant_email].filter(Boolean);

            return candidates.some(cand => {
                const rawCand = String(cand).trim().toLowerCase();
                if (!rawCand) return false;
                if (rawCand === rawInput) return true;

                const normCand = normalizeMerchantNameForLockMatch(rawCand);
                if (normCand.length < 2) return false;
                if (normCand === normInput) return true;
                if (normCand.replace(/\s+/g, '') === normInputNoSpace) return true;

                const candParts = normCand.split(' ').filter(Boolean);
                if (inputParts.length === 1 && normInput.length >= 3 && candParts[0] === normInput) {
                    return true;
                }
                if (candParts.length === 1 && normCand.length >= 3 && inputParts[0] === normCand) {
                    return true;
                }
                return false;
            });
        };

        const customerPendingLocks = computed(() => {
            if (!isLoggedIn.value || (!isAdmin.value && !isEmployee.value)) return [];
            const name = calcForm.value.customerName;
            if (!name || String(name).trim().length < 2) return [];
            return pendingLocks.value.filter(l =>
                l.status === 'pending' &&
                !currentBillLocks.value.includes(l.id) &&
                isCustomerNameMatchingLock(name, l)
            );
        });

        const customerPendingLockSummary = computed(() => {
            const locks = customerPendingLocks.value;
            if (locks.length === 0) return null;

            let totalWeight = 0;
            let totalAmount = 0;
            let buyCount = 0;
            let sellCount = 0;

            locks.forEach(l => {
                const w = Number(l.weight_baht) || 0;
                const p = Number(l.locked_price) || 0;
                totalWeight += w;
                totalAmount += w * p;
                if (l.type === 'sell') sellCount++;
                else buyCount++;
            });

            const avgPrice = totalWeight > 0 ? totalAmount / totalWeight : 0;
            const firstLock = locks[0];
            const merchantName = (merchantEmailMappings.value && (
                merchantEmailMappings.value[firstLock.merchant_email] ||
                (firstLock.merchant_email && merchantEmailMappings.value[firstLock.merchant_email.toLowerCase()])
            )) || firstLock.merchant_name || firstLock.merchant_email || '';

            return {
                count: locks.length,
                totalWeight: Number(totalWeight.toFixed(4)),
                totalAmount,
                avgPrice,
                buyCount,
                sellCount,
                merchantName
            };
        });

        const goToCustomerPendingLocks = () => {
            if (customerPendingLockSummary.value && customerPendingLockSummary.value.merchantName) {
                activeLockFilter.value = customerPendingLockSummary.value.merchantName;
            }
            currentTab.value = 'price_locks';
        };

        const formatThaiDate = (dateStr) => {
            if (!dateStr || dateStr.length !== 10) return dateStr;
            const [y, m, d] = dateStr.split('-');
            const months = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
            return `${parseInt(d)} ${months[parseInt(m) - 1]} ${parseInt(y) + 543}`;
        };

        const formatThaiDateTime = (dateStr) => {
            if (!dateStr) return '-';
            try {
                const date = new Date(dateStr);
                const day = String(date.getDate()).padStart(2, '0');
                const month = String(date.getMonth() + 1).padStart(2, '0');
                const year = date.getFullYear() + 543;
                const hours = String(date.getHours()).padStart(2, '0');
                const minutes = String(date.getMinutes()).padStart(2, '0');
                return `${day}/${month}/${year} ${hours}:${minutes}`;
            } catch (e) {
                return dateStr;
            }
        };

        const isPhoneValid = computed(() => {
            return /^0\d{9}$/.test(calcForm.value.phone);
        });

        const isIdCardValid = computed(() => {
            const id = calcForm.value.idCard;
            if (!id) return true;
            if (!/^\d{13}$/.test(id)) return false;

            // Official Thai ID Checksum Verification
            let sum = 0;
            for (let i = 0; i < 12; i++) {
                sum += parseInt(id.charAt(i)) * (13 - i);
            }
            const checkDigit = (11 - (sum % 11)) % 10;
            return parseInt(id.charAt(12)) === checkDigit;
        });

        const isCardExpired = computed(() => {
            if (!calcForm.value.expireDate) return false;
            try {
                const cardDate = new Date(calcForm.value.expireDate);
                const today = new Date();
                today.setHours(0, 0, 0, 0); // Check by day
                return cardDate < today;
            } catch (e) {
                return false;
            }
        });

        const checkIsMerchant = (name, idCard, tier) => {
            if (tier && ['vip', 'vvip', 'network', 'network_vip', 'network_vvip'].includes(tier)) return true;
            if (name) {
                const trimmed = String(name).trim();
                if (trimmed.includes('พ่อค้า')) return true;
                if (merchantEmailMappings.value && Object.values(merchantEmailMappings.value).some(mName => mName && String(mName).trim() === trimmed)) return true;
                if (premiumCustomersList.value && premiumCustomersList.value.some(c => c.customer_name && String(c.customer_name).trim() === trimmed)) return true;
            }
            if (idCard && String(idCard).trim() !== '') {
                const trimmedId = String(idCard).trim();
                if (premiumCustomersList.value && premiumCustomersList.value.some(c => c.id_card && String(c.id_card).trim() === trimmedId)) return true;
            }
            return false;
        };

        const isMerchantCustomer = computed(() => {
            return checkIsMerchant(calcForm.value.customerName, calcForm.value.idCard, calcForm.value.customerTier);
        });

        const isItemOrBillMerchant = (item) => {
            if (item && item.isMerchant) return true;
            const name = (item && item.customerName) || calcForm.value.customerName;
            const idCard = (item && item.idCard) || calcForm.value.idCard;
            const tier = (item && item.customerTier) || calcForm.value.customerTier;
            return checkIsMerchant(name, idCard, tier);
        };

        const isPercentValid = computed(() => {
            const type = calcForm.value.type;
            if (type === 'redeem' || type === 'tong_tang') {
                return true;
            }
            if (calcForm.value.percent === null || calcForm.value.percent === undefined || calcForm.value.percent === '') {
                return false;
            }
            const num = Number(calcForm.value.percent);
            if (isNaN(num) || num <= 0 || num > 100) {
                return false;
            }

            // ลูกค้าทุกหมวดหมู่ ประเภทสินทรัพย์ เงิน: ต้องเป็นจำนวนเต็ม 1-100 เท่านั้น (ห้ามกรอกทศนิยม)
            if (type === 'silver') {
                const strVal = String(calcForm.value.percent).trim();
                return /^\d+$/.test(strVal) && Number(strVal) >= 1 && Number(strVal) <= 100;
            }

            // พ่อค้าในเครือข่าย (VVIP)
            if (calcForm.value.customerTier === 'network_vvip') {
                const strVal = String(calcForm.value.percent).trim();
                if (type === 'tong_lom') {
                    // ทองหลอม: ต้องเป็นจำนวนเต็ม 1-100 เท่านั้น (ห้ามกรอกทศนิยม)
                    return /^\d+$/.test(strVal) && Number(strVal) >= 1 && Number(strVal) <= 100;
                } else {
                    // สินทรัพย์ประเภทอื่น: กรอกทศนิยม 1 ตำแหน่งได้เหมือนลูกค้าทั่วไป
                    return /^\d+(\.\d)?$/.test(strVal) && Number(strVal) >= 1 && Number(strVal) <= 100;
                }
            }

            // พ่อค้าที่ไม่ใช่พ่อค้าในเครือข่าย (VVIP): บังคับกรอกทศนิยม 2 ตำแหน่งเมื่อเป็นทองหลอม (เช่น 96.50 หรือ 96.00)
            if (type === 'tong_lom' && isMerchantCustomer.value && calcForm.value.customerTier !== 'network_vvip') {
                const strVal = String(calcForm.value.percent).trim();
                const num = Number(strVal);
                return /^\d+(\.\d{2})$/.test(strVal) && num >= 1 && num <= 100;
            }

            return true;
        });

        const isWeightValid = computed(() => {
            const w = calcForm.value.weight;
            if (w === null || w === undefined || w === '') return false;
            const num = Number(w);
            if (isNaN(num) || num <= 0) return false;

            // บังคับพนักงานกรอกทศนิยม 1 ตำแหน่งเมื่อเป็นเงินและลูกค้าเป็นพ่อค้า
            if (!isAdmin.value && calcForm.value.type === 'silver' && isMerchantCustomer.value) {
                const strVal = String(w).trim();
                return /^\d+(\.\d{1})$/.test(strVal);
            }

            return true;
        });

        const isBaseValid = computed(() => {
            return isWeightValid.value && isPercentValid.value;
        });

        const isFormValid = computed(() => {
            const baseValid = isBaseValid.value;

            if (isLoggedIn.value) {
                // Admin bypass: can evaluate and add to bill even if incomplete
                if (isAdmin.value) {
                    return baseValid && isIdCardValid.value;
                }

                // Must have name and valid ID format
                const identityValid = isIdCardValid.value && calcForm.value.customerName.trim().length > 1;

                // Employee mode must have Phone, Photo, and Signature to add to bill
                const hasPhone = isPhoneValid.value;
                const hasPhoto = productPhoto.value !== null;
                const hasSignature = (signaturePad && !signaturePad.isEmpty()) || lastSignature.value !== null;

                return baseValid && identityValid && hasPhone && hasPhoto && hasSignature;
            }
            return baseValid;
        });

        const currentAssetPrice = computed(() => {
            if (calcForm.value.type === 'tong_lom' || calcForm.value.type === 'tong_roop' || calcForm.value.type === 'tong_tang' || calcForm.value.type === 'redeem') {
                return Number(goldPrice.value) || 0;
            } else if (calcForm.value.type === 'silver') {
                const multiplier = useSilverDeduction.value ? (100 - (Number(silverDeduction.value) || 0)) / 100 : 1;
                let price = Math.floor((Number(manualSilverPrice.value) || 0) * multiplier);

                if (calcForm.value.customerTier === 'vip') {
                    price += (Number(silverPremiumAmountVip.value) || 0);
                } else if (calcForm.value.customerTier === 'vvip') {
                    price += (Number(silverPremiumAmountVvip.value) || 0);
                } else if (calcForm.value.customerTier === 'network') {
                    price += (Number(silverPremiumAmountNetwork.value) || 0);
                } else if (calcForm.value.customerTier === 'network_vip') {
                    price += (Number(silverPremiumAmountNetworkVip.value) || 0);
                } else if (calcForm.value.customerTier === 'network_vvip') {
                    price += (Number(silverPremiumAmountNetworkVvip.value) || 0);
                }

                return price;
            }
            return 0;
        });

        watch(() => calcForm.value.type, (newType) => {
            if (lockedBillPrice.value) {
                calcForm.value.manualPrice = lockedBillPrice.value;
            } else if (priceEditStatus.value === 'approved' || isAdmin.value || calcForm.value.manualPrice) {
                // คงราคาที่ขอแก้ไข / ปรับเองไว้ ไม่ล้างออกเมื่อเปลี่ยนประเภทสินทรัพย์ (จนกว่าจะพิมพ์บิล)
            } else {
                calcForm.value.manualPrice = null;
            }
            if (newType === 'tong_roop') {
                calcForm.value.percent = isMerchantCustomer.value ? (calcForm.value.customerTier === 'network_vvip' ? '96.5' : '96.50') : '96';
            } else if (newType === 'redeem' || newType === 'tong_tang') {
                calcForm.value.percent = null;
            } else if (newType === 'silver' && calcForm.value.percent) {
                const str = String(calcForm.value.percent).trim();
                if (str.includes('.')) {
                    calcForm.value.percent = str.split('.')[0];
                }
            } else if (newType === 'tong_lom') {
                if (calcForm.value.customerTier === 'network_vvip' && calcForm.value.percent) {
                    const str = String(calcForm.value.percent).trim();
                    if (str.includes('.')) {
                        calcForm.value.percent = str.split('.')[0];
                    }
                } else if (isMerchantCustomer.value && calcForm.value.percent) {
                    const str = String(calcForm.value.percent).trim();
                    if (str === '96') {
                        calcForm.value.percent = '96.50';
                    }
                }
            }
        });

        watch(() => calcForm.value.manualPrice, (newPrice) => {
            if (lockedBillPrice.value && newPrice) {
                lockedBillPrice.value = newPrice;
            }
        });

        watch(isMerchantCustomer, (isMerchant) => {
            if (calcForm.value.type === 'tong_roop') {
                if (isMerchant && (calcForm.value.percent === '96.00' || calcForm.value.percent === '96' || !calcForm.value.percent)) {
                    calcForm.value.percent = (calcForm.value.customerTier === 'network_vvip') ? '96.5' : '96.50';
                } else if (!isMerchant && (calcForm.value.percent === '96.50' || calcForm.value.percent === '96.5')) {
                    calcForm.value.percent = '96';
                }
            } else if (calcForm.value.type === 'tong_lom') {
                if (isMerchant && calcForm.value.customerTier !== 'network_vvip') {
                    if (calcForm.value.percent === '96') {
                        calcForm.value.percent = '96.50';
                    }
                }
            }
        });

        watch(() => calcForm.value.customerTier, (newTier) => {
            if (newTier === 'network_vvip' && calcForm.value.percent) {
                const str = String(calcForm.value.percent).trim();
                if (str.includes('.')) {
                    if (calcForm.value.type === 'tong_lom') {
                        calcForm.value.percent = str.split('.')[0];
                    } else {
                        const parts = str.split('.');
                        calcForm.value.percent = parts[0] + '.' + parts[1].substring(0, 1);
                    }
                }
            }
        });

        const onPercentKeydown = (event, tier, type) => {
            const controlKeys = ['Backspace', 'Tab', 'Enter', 'Escape', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Delete', 'Home', 'End'];
            if (controlKeys.includes(event.key)) {
                return;
            }
            if (event.ctrlKey || event.metaKey || event.altKey) {
                return;
            }

            const target = event.target;
            const currentVal = target ? String(target.value || '') : '';
            const selStart = target ? (target.selectionStart ?? currentVal.length) : currentVal.length;
            const selEnd = target ? (target.selectionEnd ?? currentVal.length) : currentVal.length;

            const isDot = event.key === '.' || event.key === ',';
            const isDigit = /^[0-9]$/.test(event.key);

            if (!isDot && !isDigit) {
                event.preventDefault();
                return;
            }

            // ลูกค้าทุกหมวดหมู่ ประเภทสินทรัพย์ เงิน: ดักห้ามกรอกจุดทศนิยม และดักไม่ให้พิมพ์ต่อหากทำให้ค่าเกิน 100 (ไม่ต้องปัดขึ้น)
            if (type === 'silver') {
                if (isDot) {
                    event.preventDefault();
                    return;
                }
                if (isDigit) {
                    const nextValStr = currentVal.slice(0, selStart) + event.key + currentVal.slice(selEnd);
                    const nextNum = parseInt(nextValStr, 10);
                    if (!isNaN(nextNum) && nextNum > 100) {
                        event.preventDefault();
                        return;
                    }
                }
                return;
            }

            if (tier === 'network_vvip') {
                if (type === 'tong_lom') {
                    // ทองหลอม VVIP: ดักห้ามกรอกจุดทศนิยม
                    if (isDot) {
                        event.preventDefault();
                        return;
                    }
                    // ดักไม่ให้พิมพ์ต่อหากทำให้ค่าเกิน 100 (ไม่ต้องปัดขึ้น)
                    if (isDigit) {
                        const nextValStr = currentVal.slice(0, selStart) + event.key + currentVal.slice(selEnd);
                        const nextNum = parseInt(nextValStr, 10);
                        if (!isNaN(nextNum) && nextNum > 100) {
                            event.preventDefault();
                            return;
                        }
                    }
                } else {
                    // สินทรัพย์ประเภทอื่น VVIP (เช่น ทองรูปพรรณ, เงิน): กรอกทศนิยม 1 ตำแหน่งได้เหมือนลูกค้าทั่วไป
                    if (isDot) {
                        const nextValStr = currentVal.slice(0, selStart) + '.' + currentVal.slice(selEnd);
                        if ((currentVal.includes('.') && selStart === selEnd) || nextValStr.split('.').length > 2) {
                            event.preventDefault();
                            return;
                        }
                    }
                    if (isDigit) {
                        const nextValStr = currentVal.slice(0, selStart) + event.key + currentVal.slice(selEnd);
                        if (nextValStr.includes('.')) {
                            const decimalPart = nextValStr.split('.')[1];
                            if (decimalPart && decimalPart.length > 1) {
                                event.preventDefault();
                                return;
                            }
                        }
                        const nextNum = parseFloat(nextValStr);
                        if (!isNaN(nextNum) && nextNum > 100) {
                            event.preventDefault();
                            return;
                        }
                    }
                }
            } else if (type === 'tong_lom' && (isMerchantCustomer.value || ['vip', 'vvip', 'network', 'network_vip'].includes(tier))) {
                // พ่อค้าที่ไม่ใช่ VVIP สำหรับทองหลอม: บังคับทศนิยม 2 ตำแหน่ง (ดักห้ามจุดซ้ำ, ไม่เกิน 2 ตำแหน่งหลังจุด, และค่าไม่เกิน 100)
                if (isDot) {
                    const nextValStr = currentVal.slice(0, selStart) + '.' + currentVal.slice(selEnd);
                    if ((currentVal.includes('.') && selStart === selEnd) || nextValStr.split('.').length > 2) {
                        event.preventDefault();
                        return;
                    }
                }
                if (isDigit) {
                    const nextValStr = currentVal.slice(0, selStart) + event.key + currentVal.slice(selEnd);
                    if (nextValStr.includes('.')) {
                        const decimalPart = nextValStr.split('.')[1];
                        if (decimalPart && decimalPart.length > 2) {
                            event.preventDefault();
                            return;
                        }
                    }
                    const nextNum = parseFloat(nextValStr);
                    if (!isNaN(nextNum) && nextNum > 100) {
                        event.preventDefault();
                        return;
                    }
                }
            } else {
                if (isDot) {
                    const nextValStr = currentVal.slice(0, selStart) + '.' + currentVal.slice(selEnd);
                    if ((currentVal.includes('.') && selStart === selEnd) || nextValStr.split('.').length > 2) {
                        event.preventDefault();
                        return;
                    }
                }
                if (isDigit) {
                    const nextValStr = currentVal.slice(0, selStart) + event.key + currentVal.slice(selEnd);
                    const nextNum = parseFloat(nextValStr);
                    if (!isNaN(nextNum) && nextNum > 100) {
                        event.preventDefault();
                        return;
                    }
                }
            }
        };

        // Enforce integer for percent (tong_lom VVIP) and decimals according to tier/type
        watch(() => calcForm.value.percent, (val, oldVal) => {
            if (val !== null && val !== undefined && val !== '') {
                // If it's a string, clean up any invalid characters (keep only numbers and one decimal point)
                let strVal = String(val).trim();

                // Remove any character that is not a digit or decimal point
                strVal = strVal.replace(/[^0-9.]/g, '');

                // Keep only the first decimal point
                const dotIndex = strVal.indexOf('.');
                if (dotIndex !== -1) {
                    strVal = strVal.substring(0, dotIndex + 1) + strVal.substring(dotIndex + 1).replace(/\./g, '');
                }

                if (strVal === '') {
                    if (val !== '') calcForm.value.percent = '';
                    return;
                }

                let num = parseFloat(strVal);
                if (isNaN(num)) {
                    if (val !== '') calcForm.value.percent = '';
                    return;
                }

                const isPremium = isMerchantCustomer.value;
                const type = calcForm.value.type;
                const tier = calcForm.value.customerTier;

                // ลูกค้าทุกหมวดหมู่ ประเภทสินทรัพย์ เงิน: จำนวนเต็ม 1-100 ไม่ปัดขึ้น ดักไม่ให้พิมพ์ต่อ
                if (type === 'silver') {
                    if (strVal.includes('.')) {
                        strVal = strVal.split('.')[0];
                    }
                    let intNum = parseInt(strVal, 10);
                    if (isNaN(intNum)) {
                        calcForm.value.percent = '';
                        return;
                    }
                    if (intNum > 100) {
                        // ไม่ปัดขึ้นเป็น 100 ให้คงค่าเดิมที่ถูกต้อง
                        if (oldVal !== undefined && oldVal !== null && oldVal !== '' && Number(oldVal) <= 100) {
                            calcForm.value.percent = String(oldVal);
                        } else {
                            calcForm.value.percent = String(strVal).slice(0, 2);
                        }
                        return;
                    }
                    const finalStr = String(intNum);
                    if (val !== finalStr) calcForm.value.percent = finalStr;
                    return;
                }

                if (tier === 'network_vvip') {
                    if (type === 'tong_lom') {
                        // ทองหลอม VVIP: จำนวนเต็ม 1-100 ไม่ปัดขึ้น ดักไม่ให้พิมพ์ต่อ
                        if (strVal.includes('.')) {
                            strVal = strVal.split('.')[0];
                        }
                        let intNum = parseInt(strVal, 10);
                        if (isNaN(intNum)) {
                            calcForm.value.percent = '';
                            return;
                        }
                        if (intNum > 100) {
                            // ไม่ปัดขึ้นเป็น 100 ให้คงค่าเดิมที่ถูกต้อง
                            if (oldVal !== undefined && oldVal !== null && oldVal !== '' && Number(oldVal) <= 100) {
                                calcForm.value.percent = String(oldVal);
                            } else {
                                calcForm.value.percent = String(strVal).slice(0, 2);
                            }
                            return;
                        }
                        const finalStr = String(intNum);
                        if (val !== finalStr) calcForm.value.percent = finalStr;
                        return;
                    } else {
                        // สินค้าประเภทอื่น VVIP: ทศนิยมได้ 1 ตำแหน่งเหมือนลูกค้าทั่วไป
                        if (num > 100) {
                            if (oldVal !== undefined && oldVal !== null && oldVal !== '' && Number(oldVal) <= 100) {
                                calcForm.value.percent = String(oldVal);
                            } else {
                                calcForm.value.percent = '100';
                            }
                            return;
                        }
                        if (strVal.includes('.')) {
                            const parts = strVal.split('.');
                            if (parts[1] && parts[1].length > 1) {
                                strVal = parts[0] + '.' + parts[1].substring(0, 1);
                            }
                        }
                        if (val !== strVal) calcForm.value.percent = strVal;
                        return;
                    }
                }

                // ลูกค้ากลุ่มอื่น
                if (num > 100) {
                    calcForm.value.percent = 100;
                    return;
                }

                let allowDecimal = false;
                let decimalPlaces = 2;
                if (isAdmin.value) {
                    allowDecimal = true;
                    decimalPlaces = 2;
                } else if (type === 'tong_roop') {
                    allowDecimal = true;
                    decimalPlaces = isPremium ? 2 : 1;
                } else if (type === 'tong_lom' && isPremium) {
                    allowDecimal = true;
                    decimalPlaces = 2;
                }

                if (allowDecimal) {
                    // Allow decimals up to 2 places, max 100
                    if (strVal.includes('.')) {
                        const parts = strVal.split('.');
                        if (parts[1] && parts[1].length > decimalPlaces) {
                            strVal = parts[0] + '.' + parts[1].substring(0, decimalPlaces);
                        }
                    }
                    if (val !== strVal) calcForm.value.percent = strVal;
                } else {
                    // Enforce integer, max 100
                    if (num < 1 && num > 0) num = 1;
                    const intStr = String(Math.floor(num));
                    if (val !== intStr) calcForm.value.percent = intStr;
                }
            }
        });

        watch([() => calcForm.value.weight, () => calcForm.value.type, () => calcForm.value.customerTier, () => calcForm.value.customerName], ([w, t, tier]) => {
            if (w !== null && w !== undefined && w !== '') {
                // If it's a string, clean up any invalid characters (keep only numbers and one decimal point)
                let strVal = String(w).trim().replace(/[^0-9.]/g, '');
                const dotIndex = strVal.indexOf('.');
                if (dotIndex !== -1) {
                    strVal = strVal.substring(0, dotIndex + 1) + strVal.substring(dotIndex + 1).replace(/\./g, '');
                }

                if (strVal === '') {
                    if (w !== '') calcForm.value.weight = '';
                    return;
                }

                let numW = parseFloat(strVal);
                if (isNaN(numW)) {
                    if (w !== '') calcForm.value.weight = '';
                    return;
                }

                // พนักงานให้กรอกทศนิยม 2 ตำแหน่งได้เฉพาะลูกค้า VIP/VVIP/Network/Network VIP/ชื่อพ่อค้า หรือ ทองหลอม/ทองแท่ง ส่วน Admin ได้ 2 ตำแหน่งเสมอ
                // แต่ถ้าเป็นเงิน (silver) ของพ่อค้า ให้จำกัดทศนิยม 1 ตำแหน่ง
                let decimalPoints = 1;
                if (t === 'silver' && isMerchantCustomer.value) {
                    decimalPoints = 1;
                } else if (isAdmin.value || isMerchantCustomer.value || t === 'tong_lom' || t === 'tong_tang') {
                    decimalPoints = 2;
                }

                if (strVal.includes('.')) {
                    const parts = strVal.split('.');
                    if (parts[1] && parts[1].length > decimalPoints) {
                        strVal = parts[0] + '.' + parts[1].substring(0, decimalPoints);
                    }
                }
                if (w !== strVal) calcForm.value.weight = strVal;
            }
        });

        const accumulatedGoldWeight = computed(() => {
            return billItems.value
                .filter(item => item.type !== 'silver')
                .reduce((sum, item) => sum + Number(item.weight), 0);
        });

        const calculatedResult = computed(() => {
            let base = 0;
            let premium = 0;
            let net = 0;

            const tForm = calcForm.value;
            const w = Number(tForm.weight) || 0;
            const p = Number(tForm.percent) || 0;
            const refPrice = Number(tForm.manualPrice) > 0 ? Number(tForm.manualPrice) : currentAssetPrice.value;

            const gp = Math.floor(refPrice);
            const sp = Math.floor(refPrice);

            if (tForm.type === 'tong_lom') {
                base = gp;
                let activePremium = premiums.value.find(pr => Math.floor(p) >= pr.range_min && Math.floor(p) <= pr.range_max);
                // ทองหลอมถ้าน้ำหนักรวม >= 5 กรัม หรือเป็นลูกค้าเก่า ให้บวกพรีเมียม
                const totalWeightForPremium = accumulatedGoldWeight.value + w;
                const isVipOrVvip = (tForm.customerTier === 'vip' || tForm.customerTier === 'vvip' || tForm.customerTier === 'network' || tForm.customerTier === 'network_vip' || tForm.customerTier === 'network_vvip');
                const meetsWeightReq = isVipOrVvip || totalWeightForPremium >= 5 || isOldCustomer.value;

                let rawPremium = 0;
                let rawPercent = 0;

                let premiumType = 'fixed';

                if (tForm.customerTier === 'network' && meetsWeightReq) {
                    if (p >= 25 && p < 50) {
                        rawPremium = Number(networkGoldPremiumAmount_25_49.value) || 0;
                        rawPercent = Number(networkGoldPremiumPercent_25_49.value) || 0;
                    } else if (p >= 50 && p <= 100) {
                        rawPremium = Number(networkGoldPremiumAmount_50_100.value) || 0;
                        rawPercent = Number(networkGoldPremiumPercent_50_100.value) || 0;
                    }
                    premiumType = rawPercent > 0 ? 'percent' : 'fixed';
                } else if (tForm.customerTier === 'network_vip' && meetsWeightReq) {
                    if (p >= 25 && p < 50) {
                        rawPremium = Number(networkVipGoldPremiumAmount_25_49.value) || 0;
                        rawPercent = Number(networkVipGoldPremiumPercent_25_49.value) || 0;
                    } else if (p >= 50 && p <= 100) {
                        rawPremium = Number(networkVipGoldPremiumAmount_50_100.value) || 0;
                        rawPercent = Number(networkVipGoldPremiumPercent_50_100.value) || 0;
                    }
                    premiumType = rawPercent > 0 ? 'percent' : 'fixed';
                } else if (tForm.customerTier === 'network_vvip' && meetsWeightReq) {
                    if (p >= 25 && p < 50) {
                        rawPremium = Number(networkVvipGoldPremiumAmount_25_49.value) || 0;
                        rawPercent = Number(networkVvipGoldPremiumPercent_25_49.value) || 0;
                    } else if (p >= 50 && p <= 100) {
                        rawPremium = Number(networkVvipGoldPremiumAmount_50_100.value) || 0;
                        rawPercent = Number(networkVvipGoldPremiumPercent_50_100.value) || 0;
                    }
                    premiumType = rawPercent > 0 ? 'percent' : 'fixed';
                } else if (activePremium && meetsWeightReq) {
                    premiumType = activePremium.premium_type;
                    if (tForm.customerTier === 'vip') {
                        rawPremium = Number(activePremium.premium_amount_vip) || 0;
                        rawPercent = Number(activePremium.premium_percent_vip) || 0;
                    } else if (tForm.customerTier === 'vvip') {
                        rawPremium = Number(activePremium.premium_amount_vvip) || 0;
                        rawPercent = Number(activePremium.premium_percent_vvip) || 0;
                    } else {
                        rawPremium = Number(activePremium.premium_amount) || 0;
                        rawPercent = Number(activePremium.premium_percent) || 0;
                    }
                }

                if (premiumType === 'percent' && meetsWeightReq) {
                    premium = Math.floor(base * (rawPercent / 100));
                } else {
                    premium = rawPremium;
                }

                if (isAdmin.value && tForm.manualPremium !== null && tForm.manualPremium !== '') {
                    premium = Number(tForm.manualPremium);
                }

                const perGram = floor2((base + premium) * 0.0656);
                const withPurity = floor2(perGram * (p / 100));
                net = floor2(withPurity * w);
            } else if (tForm.type === 'tong_roop') {
                base = gp;
                const baseAfterPercent = floor2(base * (p / 100));
                const perGram = floor2(baseAfterPercent * 0.0656);
                net = floor2(perGram * w);
            } else if (tForm.type === 'redeem') {
                base = gp;
                const baseAfterPercent = floor2(base * 0.95);
                const perGram = floor2(baseAfterPercent * 0.0656);
                net = floor2(perGram * w);
            } else if (tForm.type === 'tong_tang') {
                base = gp;
                const perGram = floor2((base - 300) * 0.0656);
                net = floor2(perGram * w);
            } else if (tForm.type === 'silver') {
                const deduct13 = sp;
                base = deduct13;

                premium = 0;

                if (isAdmin.value && tForm.manualPremium !== null && tForm.manualPremium !== '') {
                    premium = Number(tForm.manualPremium);
                }

                if (isMerchantCustomer.value) {
                    const rawPerGram = ((base + premium) / 1000) * (p / 100);
                    const perGram = floor2(rawPerGram);
                    net = floor2(perGram * w);
                } else {
                    const perGram = Math.floor((base + premium) / 1000);
                    const withPercent = Math.floor(perGram * (p / 100));
                    net = Math.floor(withPercent * w);
                }
            }

            return {
                basePrice: base,
                premium: premium,
                netPrice: floor2(Math.max(0, net))
            };
        });

        const addToBill = () => {
            if (!isFormValid.value) {
                if (calcForm.value.type === 'silver' && !isPercentValid.value) {
                    showAppModal('alert', 'แจ้งเตือน', 'สำหรับสินทรัพย์เงิน ความบริสุทธิ์ (%) ต้องเป็นจำนวนเต็มเท่านั้น (ห้ามกรอกทศนิยม)');
                } else if (calcForm.value.customerTier === 'network_vvip' && calcForm.value.type === 'tong_lom' && !isPercentValid.value) {
                    showAppModal('alert', 'แจ้งเตือน', 'สำหรับลูกค้าพ่อค้าในเครือข่าย (VVIP) ความบริสุทธิ์ (%) ของทองหลอมต้องเป็นจำนวนเต็มเท่านั้น (ห้ามกรอกทศนิยม)');
                } else if (calcForm.value.customerTier === 'network_vvip' && calcForm.value.type !== 'tong_lom' && !isPercentValid.value) {
                    showAppModal('alert', 'แจ้งเตือน', 'สำหรับลูกค้าพ่อค้าในเครือข่าย (VVIP) ความบริสุทธิ์ (%) สามารถกรอกทศนิยมได้ไม่เกิน 1 ตำแหน่ง');
                } else if (calcForm.value.type === 'tong_lom' && isMerchantCustomer.value && calcForm.value.customerTier !== 'network_vvip' && !isPercentValid.value) {
                    showAppModal('alert', 'แจ้งเตือน', 'สำหรับลูกค้าพ่อค้า ต้องกรอกความบริสุทธิ์ (%) ของทองหลอมเป็นทศนิยม 2 ตำแหน่ง (เช่น 96.50 หรือ 96.00) ก่อนเพิ่มเข้าบิล');
                } else if (!isAdmin.value && calcForm.value.type === 'silver' && isMerchantCustomer.value && !isWeightValid.value) {
                    showAppModal('alert', 'แจ้งเตือน', 'สำหรับลูกค้าพ่อค้า ต้องกรอกน้ำหนักของเงินเป็นทศนิยม 1 ตำแหน่ง (เช่น 100.0 หรือ 50.5) ก่อนเพิ่มเข้าบิล');
                }
                return;
            }
            const isEditing = false; // We can add edit logic later if needed

            let perGram = 0;
            if (calcForm.value.type === 'silver' && isMerchantCustomer.value) {
                const rawPerGram = ((calculatedResult.value.basePrice + calculatedResult.value.premium) / 1000) * (Number(calcForm.value.percent) / 100);
                perGram = floor2(rawPerGram);
            } else if (Number(calcForm.value.weight) > 0) {
                perGram = calculatedResult.value.netPrice / Number(calcForm.value.weight);
            }

            billItems.value.push({
                id: Date.now() + Math.random(),
                type: calcForm.value.type,
                percent: (calcForm.value.type === 'redeem' || calcForm.value.type === 'tong_tang') ? 96.5 : Number(calcForm.value.percent),
                weight: Number(calcForm.value.weight),
                basePrice: calculatedResult.value.basePrice,
                premium: calculatedResult.value.premium,
                netPrice: calculatedResult.value.netPrice,
                customerName: calcForm.value.customerName,
                phone: calcForm.value.phone,
                idCard: calcForm.value.idCard,
                address: calcForm.value.address,
                isMerchant: isMerchantCustomer.value,
                customerTier: calcForm.value.customerTier,
                per_gram: perGram
            });
            calcForm.value.weight = null;
            calcForm.value.percent = null;
        };

        const removeBillItem = (idx) => {
            billItems.value.splice(idx, 1);
        };

        const billTotal = computed(() => {
            return billItems.value.reduce((sum, item) => sum + item.netPrice, 0);
        });

        const cashAmountToPay = computed(() => {
            return Math.max(0, billTotal.value - (transferAmount.value || 0));
        });

        const isPrintReady = computed(() => {
            if (billItems.value.length === 0) return false;

            // Admin bypass: Admin can bypass Phone/Photo/Sign but MUST have a valid ID format if entered
            if (isAdmin.value) return isIdCardValid.value;

            // Guest mode: Only check if items exist
            if (!isLoggedIn.value) return billItems.value.length > 0;

            // Employee mode: Check Phone, Photo and Signature
            const hasPhone = isPhoneValid.value;
            const hasPhoto = productPhoto.value !== null;
            const hasSignature = (signaturePad && !signaturePad.isEmpty()) || lastSignature.value !== null;

            return hasPhone && hasPhoto && hasSignature;
        });

        const formatCurrency = (val) => {
            if (val === null || val === undefined || val === '') return '0.00';
            const num = Number(val);
            if (isNaN(num)) return '0.00';
            return num.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        };

        const formatDate = (dateStr) => {
            if (!dateStr) return '-';
            return new Date(dateStr).toLocaleString('th-TH');
        };

        const formatPricePerGram = (val, type, isMerchant = false) => {
            let digits = 2;
            if (type === 'silver') {
                digits = (isMerchant || (Number(val) % 1 !== 0)) ? 2 : 0;
            }
            if (val === null || val === undefined || val === '') return digits === 0 ? '0' : '0.00';
            const num = Number(val);
            if (isNaN(num)) return digits === 0 ? '0' : '0.00';
            return num.toLocaleString('th-TH', {
                minimumFractionDigits: digits,
                maximumFractionDigits: digits
            });
        };

        const getTypeName = (type) => {
            const types = {
                'tong_lom': 'ทองหลอม',
                'tong_roop': 'ทองรูปพรรณ',
                'tong_tang': 'ทองคำแท่ง',
                'silver': 'เงิน (ซิลเวอร์)',
                'redeem': 'ไถ่ถอน'
            };
            return types[type] || type;
        };

        const initSignaturePad = (retries = 0) => {
            const canvas = document.getElementById('signature-pad-modal');

            // Check if canvas exists and is visible (width > 0)
            if (canvas && canvas.offsetWidth > 0) {
                // If there's an existing instance, shut it down completely
                if (signaturePad) {
                    signaturePad.off();
                    signaturePad = null;
                }

                // Standard scaling for high-DPI displays
                const ratio = Math.max(window.devicePixelRatio || 1, 1);
                canvas.width = canvas.offsetWidth * ratio;
                canvas.height = canvas.offsetHeight * ratio;
                canvas.getContext("2d").scale(ratio, ratio);

                // Create fresh instance with standard pen for signing
                signaturePad = new SignaturePad(canvas, {
                    backgroundColor: 'rgba(255, 255, 255, 0)',
                    penColor: 'rgb(0, 51, 153)', // Royal Blue
                    minWidth: 0.5,  // Standard for natural signing
                    maxWidth: 2.5,  // Standard for natural signing
                    velocityFilterWeight: 0.7
                });

                signaturePad.addEventListener("beginStroke", () => {
                    modalHasSignature.value = true;
                });
            } else if (retries < 30) {
                // Keep trying every 100ms for up to 3 seconds (to cover slow transitions)
                setTimeout(() => initSignaturePad(retries + 1), 100);
            }
        };

        const openSignatureModal = () => {
            showSignatureModal.value = true;
            modalHasSignature.value = lastSignature.value !== null;
            nextTick(() => {
                initSignaturePad();
                if (lastSignature.value && signaturePad) {
                    signaturePad.fromDataURL(lastSignature.value);
                }
            });
        };

        const closeSignatureModal = () => {
            showSignatureModal.value = false;
        };

        const saveModalSignature = () => {
            if (signaturePad && !signaturePad.isEmpty()) {
                // Auto-scale to fill the box if requested
                try {
                    const data = signaturePad.toData();
                    if (data && data.length > 0) {
                        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;

                        // 1. Find bounding box
                        data.forEach(stroke => {
                            stroke.points.forEach(point => {
                                if (point.x < minX) minX = point.x;
                                if (point.y < minY) minY = point.y;
                                if (point.x > maxX) maxX = point.x;
                                if (point.y > maxY) maxY = point.y;
                            });
                        });

                        const sigW = maxX - minX;
                        const sigH = maxY - minY;

                        // Check if signature has some size (not just a single dot)
                        if (sigW > 5 && sigH > 5) {
                            const canvas = signaturePad.canvas;
                            const padding = 20; // px padding
                            const availableW = canvas.offsetWidth - (padding * 2);
                            const availableH = canvas.offsetHeight - (padding * 2);

                            // 2. Calculate scale factors (preserve aspect ratio)
                            const scale = Math.min(availableW / sigW, availableH / sigH);

                            // Apply scaling to points
                            const newData = data.map(stroke => {
                                return {
                                    ...stroke,
                                    points: stroke.points.map(point => ({
                                        ...point,
                                        // Push space to the top, but slightly less than before (0.65 for a better balance)
                                        x: (point.x - minX) * scale + (canvas.offsetWidth - sigW * scale) / 2,
                                        y: (point.y - minY) * scale + (canvas.offsetHeight - sigH * scale) * 0.65
                                    }))
                                };
                            });

                            // 3. Temporarily set to BOLD settings for the final receipt output
                            signaturePad.minWidth = 2.5;
                            signaturePad.maxWidth = 5.5;

                            // 4. Update pad with scaled data (this triggers a redraw with the bold settings)
                            signaturePad.fromData(newData);
                        }
                    }
                } catch (err) {
                    console.error('Error scaling signature:', err);
                    // Fallback to original if scaling fails
                }

                lastSignature.value = signaturePad.toDataURL();
                showSignatureModal.value = false;
            } else {
                alert('กรุณาลงลายเซ็นก่อนยืนยัน');
            }
        };

        const clearModalSignature = () => {
            if (signaturePad) {
                signaturePad.clear();
                modalHasSignature.value = false;
            }
        };

        const clearSignature = () => {
            lastSignature.value = null;
            if (signaturePad) {
                signaturePad.clear();
                modalHasSignature.value = false;
            }
        };

        const handlePhotoChange = (e) => {
            const file = e.target.files[0];
            if (!file) return;

            const reader = new FileReader();
            reader.onload = (event) => {
                const img = new Image();
                img.onload = () => {
                    // Resize to keep database size low
                    const canvas = document.createElement('canvas');
                    const MAX_WIDTH = 800;
                    const MAX_HEIGHT = 800;
                    let width = img.width;
                    let height = img.height;

                    if (width > height) {
                        if (width > MAX_WIDTH) {
                            height *= MAX_WIDTH / width;
                            width = MAX_WIDTH;
                        }
                    } else {
                        if (height > MAX_HEIGHT) {
                            width *= MAX_HEIGHT / height;
                            height = MAX_HEIGHT;
                        }
                    }

                    canvas.width = width;
                    canvas.height = height;
                    const ctx = canvas.getContext('2d');
                    ctx.drawImage(img, 0, 0, width, height);

                    // Store as compressed JPEG
                    productPhoto.value = canvas.toDataURL('image/jpeg', 0.7);
                };
                img.src = event.target.result;
            };
            reader.readAsDataURL(file);
        };

        const removePhoto = () => {
            productPhoto.value = null;
            // Clear input
            const input = document.getElementById('photo-input');
            if (input) input.value = '';
        };

        // --- Price Edit Requests ---
        const priceEditStatus = ref(null); // null, 'pending', 'approved', 'rejected'
        const currentPriceEditRequestId = ref(null);
        const adminPendingRequests = ref([]);

        let priceEditPollInterval = null;

        const requestPriceEdit = async () => {
            if (!user.value || isAdmin.value) return;
            priceEditStatus.value = 'pending';
            const { data, error } = await supabase.from('price_edit_requests').insert({
                status: 'pending'
            }).select().single();

            if (data) {
                currentPriceEditRequestId.value = data.id;

                if (telegramBotToken.value) {
                    const employeeName = user.value && user.value.email ? user.value.email.split('@')[0] : 'พนักงาน';
                    let notifyMsg = `🔔 ขออนุมัติแก้ไขราคาทอง\n`;
                    notifyMsg += `👤 พนักงาน: ${employeeName}\n`;
                    notifyMsg += `📱 กรุณาตรวจสอบและอนุมัติในระบบ`;
                    sendAppNotification(notifyMsg);
                }

                // เริ่ม Polling เช็คสถานะทุก 3 วินาที แทนการใช้ Realtime (ลดโหลด DB)
                if (priceEditPollInterval) clearInterval(priceEditPollInterval);
                priceEditPollInterval = setInterval(async () => {
                    if (!currentPriceEditRequestId.value) {
                        clearInterval(priceEditPollInterval);
                        return;
                    }
                    const { data: checkData } = await supabase.from('price_edit_requests').select('status').eq('id', currentPriceEditRequestId.value).single();
                    if (checkData) {
                        priceEditStatus.value = checkData.status;
                        if (checkData.status === 'approved') {
                            clearInterval(priceEditPollInterval);
                        } else if (checkData.status === 'rejected') {
                            clearInterval(priceEditPollInterval);
                            currentPriceEditRequestId.value = null;
                            priceEditStatus.value = null;
                        }
                    }
                }, 3000);

            } else if (error) {
                console.error("Error requesting price edit:", error);
                priceEditStatus.value = null;
            }
        };

        const approvePriceEdit = async (id) => {
            await supabase.from('price_edit_requests').update({ status: 'approved', updated_at: new Date().toISOString() }).eq('id', id);
            adminPendingRequests.value = adminPendingRequests.value.filter(r => r.id !== id);
        };

        const rejectPriceEdit = async (id) => {
            await supabase.from('price_edit_requests').update({ status: 'rejected', updated_at: new Date().toISOString() }).eq('id', id);
            adminPendingRequests.value = adminPendingRequests.value.filter(r => r.id !== id);
        };

        // Realtime mechanism was removed to save disk I/O.
        // Admin refreshes page to see requests. Employee polls actively when waiting.

        const loadPendingRequests = async () => {
            if (!isAdmin.value) return;
            const { data } = await supabase.from('price_edit_requests').select('*').eq('status', 'pending');
            if (data) {
                adminPendingRequests.value = data;
            }
        };

        // Auth
        const checkAuth = async () => {
            const { data } = await supabase.auth.getSession();
            user.value = data.session?.user || null;
            if (user.value) {
                if (isAdmin.value && currentTab.value === 'history') loadTransactions();
                if ((isAdmin.value || isEmployee.value) && currentTab.value === 'delivery') loadDeliveryData();
                if (isAdmin.value || isEmployee.value) loadPendingLocks(true);

                // setupRealtimeRequests removed

                if (isAdmin.value) {
                    try {
                        loadPendingRequests();
                    } catch (e) {
                        console.error('Error loading pending requests (checkAuth):', e);
                    }
                }
            }
        };

        supabase.auth.onAuthStateChange((event, session) => {
            const prevUserId = user.value?.id;
            user.value = session?.user || null;
            // Only reload on genuine sign-in where user actually changed or freshly logged in, NOT on background TOKEN_REFRESHED / window focus
            if (event === 'SIGNED_IN' && session?.user && session.user.id !== prevUserId) {
                if (isAdmin.value && currentTab.value === 'history') loadTransactions();
                if ((isAdmin.value || isEmployee.value) && currentTab.value === 'delivery') loadDeliveryData();
                if (isAdmin.value || isEmployee.value) loadPendingLocks(true);
            }
        });

        const login = async () => {
            authLoading.value = true;
            authError.value = '';
            try {
                const { data, error } = await supabase.auth.signInWithPassword({
                    email: authForm.value.email,
                    password: authForm.value.password,
                });

                if (error) {
                    authError.value = error.message;
                    authLoading.value = false;
                } else {
                    user.value = data.user;
                    if (isAdmin.value && currentTab.value === 'history') loadTransactions();
                    if ((isAdmin.value || isEmployee.value) && currentTab.value === 'delivery') loadDeliveryData();
                    if (isAdmin.value || isEmployee.value) loadPendingLocks(true);

                    // setupRealtimeRequests removed

                    if (isAdmin.value) {
                        try {
                            loadPendingRequests();
                        } catch (e) {
                            console.error('Error loading pending requests:', e);
                        }
                    }

                    showAuth.value = false;
                    authLoading.value = false;

                    if (isMerchant.value) {
                        currentTab.value = 'realtime_price';
                    } else {
                        currentTab.value = 'calculator';
                    }
                    await showAppModal('alert', 'สำเร็จ', 'เข้าสู่ระบบสำเร็จ');
                }
            } catch (err) {
                authLoading.value = false;
                authError.value = "เกิดข้อผิดพลาดในการเชื่อมต่อเครือข่าย: " + (err.message || err);
                console.error("Login Exception:", err);
            }
        };

        const logout = async () => {
            await supabase.auth.signOut();
            user.value = null;
            currentTab.value = 'home';
        };

        // DB Data
        const loadPremiums = async () => {
            loadingPremiums.value = true;
            console.log("Loading settings and premiums...");
            try {
                // Load Gold Premiums
                const { data: goldData, error: goldError } = await supabase.from('gold_premiums').select('*').order('range_min', { ascending: true });
                if (goldError) {
                    console.error("Gold premiums fetch error:", goldError.message);
                } else if (goldData && goldData.length) {
                    premiums.value = goldData.map(p => ({
                        ...p,
                        premium_percent: p.premium_percent || 0,
                        premium_type: p.premium_type || 'fixed',
                        premium_amount_vip: p.premium_amount_vip || 0,
                        premium_percent_vip: p.premium_percent_vip || 0,
                        premium_amount_vvip: p.premium_amount_vvip || 0,
                        premium_percent_vvip: p.premium_percent_vvip || 0
                    }));
                    console.log("Gold premiums loaded:", goldData.length, "rows");
                }

                // Load Global Settings (Silver Deduction)
                const { data: settingsData, error: settingsError } = await supabase.from('global_settings').select('*');
                if (settingsError) {
                    console.error("Global settings fetch error:", settingsError.message);
                } else if (settingsData) {
                    const lateRateSetting = settingsData.find(s => s.key === 'late_deduction_rate');
                    if (lateRateSetting && lateRateSetting.value !== null) {
                        lateDeductionRate.value = Number(lateRateSetting.value);
                    }
                    const tgTokenSetting = settingsData.find(s => s.key === 'telegram_bot_token');
                    if (tgTokenSetting && tgTokenSetting.value_text) {
                        telegramBotToken.value = tgTokenSetting.value_text;
                    }
                    const tgChatSetting = settingsData.find(s => s.key === 'telegram_chat_id');
                    if (tgChatSetting && tgChatSetting.value_text) {
                        telegramChatId.value = tgChatSetting.value_text;
                    }

                    const mappingSetting = settingsData.find(s => s.key === 'merchant_email_mappings');
                    if (mappingSetting && mappingSetting.value_text) {
                        try {
                            merchantEmailMappings.value = JSON.parse(mappingSetting.value_text) || {};
                        } catch (e) {
                            console.error("Error parsing merchant_email_mappings:", e);
                            merchantEmailMappings.value = {};
                        }
                    } else {
                        merchantEmailMappings.value = {};
                    }

                    const lockScheduleSetting = settingsData.find(s => s.key === 'merchant_lock_schedule');
                    if (lockScheduleSetting) {
                        applyMerchantLockScheduleSetting(lockScheduleSetting);
                        lastLockScheduleLoadedAt = Date.now();
                    } else {
                        lockScheduleLoaded.value = true;
                    }

                    const silverSetting = settingsData.find(s => s.key === 'silver_deduction');
                    if (silverSetting && silverSetting.value !== null) {
                        silverDeduction.value = Number(silverSetting.value);
                        console.log("Silver deduction setting loaded:", silverDeduction.value);
                    }
                    const useDeductionSetting = settingsData.find(s => s.key === 'use_silver_deduction');
                    if (useDeductionSetting && useDeductionSetting.value !== null) {
                        useSilverDeduction.value = Number(useDeductionSetting.value) === 1;
                    }
                    const manualPriceSetting = settingsData.find(s => s.key === 'manual_silver_price');
                    if (manualPriceSetting && manualPriceSetting.value !== null) {
                        manualSilverPrice.value = Number(manualPriceSetting.value);
                    }
                    const useManualSetting = settingsData.find(s => s.key === 'use_manual_silver_price');
                    if (useManualSetting && useManualSetting.value !== null) {
                        useManualSilverPrice.value = Number(useManualSetting.value) === 1;
                    }
                    const employeeSilverUpdateSetting = settingsData.find(s => s.key === 'employee_last_silver_update');
                    if (employeeSilverUpdateSetting && employeeSilverUpdateSetting.value !== null) {
                        employeeLastSilverUpdate.value = employeeSilverUpdateSetting.value;
                    }

                    const getSetting = (k, def) => {
                        const s = settingsData.find(s => s.key === k);
                        return (s && s.value !== null) ? Number(s.value) : def;
                    };
                    silverPremiumAmountVip.value = getSetting('silver_premium_amount_vip', 0);
                    silverPremiumAmountVvip.value = getSetting('silver_premium_amount_vvip', 0);
                    silverPremiumAmountNetwork.value = getSetting('silver_premium_amount_network', 0);
                    silverPremiumAmountNetworkVip.value = getSetting('silver_premium_amount_network_vip', 0);
                    silverPremiumAmountNetworkVvip.value = getSetting('silver_premium_amount_network_vvip', 0);

                    networkGoldPremiumAmount_25_49.value = getSetting('network_gold_amount_25_49', 0);
                    networkGoldPremiumPercent_25_49.value = getSetting('network_gold_percent_25_49', 0);
                    networkGoldPremiumAmount_50_100.value = getSetting('network_gold_amount_50_100', 0);
                    networkGoldPremiumPercent_50_100.value = getSetting('network_gold_percent_50_100', 0);

                    networkVipGoldPremiumAmount_25_49.value = getSetting('network_vip_gold_amount_25_49', 0);
                    networkVipGoldPremiumPercent_25_49.value = getSetting('network_vip_gold_percent_25_49', 0);
                    networkVipGoldPremiumAmount_50_100.value = getSetting('network_vip_gold_amount_50_100', 0);
                    networkVipGoldPremiumPercent_50_100.value = getSetting('network_vip_gold_percent_50_100', 0);

                    networkVvipGoldPremiumAmount_25_49.value = getSetting('network_vvip_gold_amount_25_49', 0);
                    networkVvipGoldPremiumPercent_25_49.value = getSetting('network_vvip_gold_percent_25_49', 0);
                    networkVvipGoldPremiumAmount_50_100.value = getSetting('network_vvip_gold_amount_50_100', 0);
                    networkVvipGoldPremiumPercent_50_100.value = getSetting('network_vvip_gold_percent_50_100', 0);
                }

                await loadPremiumCustomers();
            } catch (err) {
                console.error("Critical error loading premiums/settings:", err);
            } finally {
                loadingPremiums.value = false;
            }
        };

        const savePremiums = async () => {
            saving.value = true;
            // Save Gold Premiums
            for (const p of premiums.value) {
                if (p.id) {
                    await supabase.from('gold_premiums').update({
                        premium_amount: p.premium_amount,
                        premium_percent: p.premium_percent || 0,
                        premium_type: p.premium_type || 'fixed',
                        premium_amount_vip: p.premium_amount_vip || 0,
                        premium_percent_vip: p.premium_percent_vip || 0,
                        premium_amount_vvip: p.premium_amount_vvip || 0,
                        premium_percent_vvip: p.premium_percent_vvip || 0
                    }).eq('id', p.id);
                }
            }
            // Save Settings
            await supabase.from('global_settings').upsert([
                { key: 'silver_deduction', value: Number(silverDeduction.value) || 0 },
                { key: 'use_silver_deduction', value: useSilverDeduction.value ? 1 : 0 },
                { key: 'manual_silver_price', value: Number(manualSilverPrice.value) || 0 },
                { key: 'use_manual_silver_price', value: useManualSilverPrice.value ? 1 : 0 },
                { key: 'silver_premium_amount_vip', value: Number(silverPremiumAmountVip.value) || 0 },
                { key: 'silver_premium_amount_vvip', value: Number(silverPremiumAmountVvip.value) || 0 },
                { key: 'silver_premium_amount_network', value: Number(silverPremiumAmountNetwork.value) || 0 },
                { key: 'silver_premium_amount_network_vip', value: Number(silverPremiumAmountNetworkVip.value) || 0 },
                { key: 'network_gold_amount_25_49', value: Number(networkGoldPremiumAmount_25_49.value) || 0 },
                { key: 'network_gold_percent_25_49', value: Number(networkGoldPremiumPercent_25_49.value) || 0 },
                { key: 'network_gold_amount_50_100', value: Number(networkGoldPremiumAmount_50_100.value) || 0 },
                { key: 'network_gold_percent_50_100', value: Number(networkGoldPremiumPercent_50_100.value) || 0 },
                { key: 'network_vip_gold_amount_25_49', value: Number(networkVipGoldPremiumAmount_25_49.value) || 0 },
                { key: 'network_vip_gold_percent_25_49', value: Number(networkVipGoldPremiumPercent_25_49.value) || 0 },
                { key: 'network_vip_gold_amount_50_100', value: Number(networkVipGoldPremiumAmount_50_100.value) || 0 },
                { key: 'network_vip_gold_percent_50_100', value: Number(networkVipGoldPremiumPercent_50_100.value) || 0 },
                { key: 'silver_premium_amount_network_vvip', value: Number(silverPremiumAmountNetworkVvip.value) || 0 },
                { key: 'network_vvip_gold_amount_25_49', value: Number(networkVvipGoldPremiumAmount_25_49.value) || 0 },
                { key: 'network_vvip_gold_percent_25_49', value: Number(networkVvipGoldPremiumPercent_25_49.value) || 0 },
                { key: 'network_vvip_gold_amount_50_100', value: Number(networkVvipGoldPremiumAmount_50_100.value) || 0 },
                { key: 'network_vvip_gold_percent_50_100', value: Number(networkVvipGoldPremiumPercent_50_100.value) || 0 },
                { key: 'merchant_email_mappings', value: 0, value_text: JSON.stringify(merchantEmailMappings.value || {}) },
                {
                    key: 'merchant_lock_schedule',
                    value: merchantLockSchedule.value.enabled ? 1 : 0,
                    value_text: JSON.stringify({
                        enabled: Boolean(merchantLockSchedule.value.enabled),
                        startTime: merchantLockSchedule.value.startTime || '09:00',
                        endTime: merchantLockSchedule.value.endTime || '17:00',
                        days: Array.isArray(merchantLockSchedule.value.days) ? merchantLockSchedule.value.days.map(Number) : [0, 1, 2, 3, 4, 5, 6]
                    })
                }
            ], { onConflict: 'key' });

            saving.value = false;
            await showAppModal('alert', 'สำเร็จ', 'บันทึกการตั้งค่าสำเร็จ');
        };

        const saveAttendanceSettings = async () => {
            saving.value = true;
            try {
                await supabase.from('global_settings').upsert([
                    { key: 'late_deduction_rate', value: Number(lateDeductionRate.value) || 0 }
                ]);
                await showAppModal('alert', 'สำเร็จ', 'บันทึกการตั้งค่าลงเวลาสำเร็จ');
            } catch (e) {
                console.error(e);
                alert('เกิดข้อผิดพลาดในการบันทึก');
            } finally {
                saving.value = false;
            }
        };

        const saveTelegramSettings = async () => {
            saving.value = true;
            try {
                await supabase.from('global_settings').upsert([
                    { key: 'telegram_bot_token', value: 0, value_text: telegramBotToken.value || '' },
                    { key: 'telegram_chat_id', value: 0, value_text: telegramChatId.value || '' }
                ]);
                await showAppModal('alert', 'สำเร็จ', 'บันทึกการตั้งค่า Telegram สำเร็จ');
            } catch (e) {
                console.error(e);
                await showAppModal('alert', 'เกิดข้อผิดพลาด', 'ไม่สามารถบันทึกการตั้งค่า Telegram ได้');
            } finally {
                saving.value = false;
            }
        };

        const detectTelegramChatId = async () => {
            if (!telegramBotToken.value) {
                await showAppModal('alert', 'แจ้งเตือน', 'กรุณากรอก Telegram Bot Token ก่อน');
                return;
            }
            detectingTelegramChat.value = true;
            try {
                const res = await fetch('/api/telegram_get_updates', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ token: telegramBotToken.value })
                });
                const data = await res.json();
                if (data.ok && data.result && data.result.length > 0) {
                    const messages = data.result
                        .map(u => u.message || u.channel_post || (u.my_chat_member ? { chat: u.my_chat_member.chat } : null))
                        .filter(Boolean);

                    if (messages.length > 0) {
                        const lastMsg = messages[messages.length - 1];
                        const chat = lastMsg.chat;
                        telegramChatId.value = String(chat.id);
                        const chatName = chat.title || (chat.first_name ? `${chat.first_name} ${chat.last_name || ''}`.trim() : '') || chat.username || 'แชทนี้';
                        await showAppModal('alert', 'ดึง Chat ID สำเร็จ 🎉', `พบ Chat ID: ${chat.id}\nชื่อแชท: ${chatName}\n\nกรุณากด "บันทึก" เพื่อยืนยันการใช้งาน`);
                    } else {
                        await showAppModal('alert', 'ไม่พบข้อความ', 'ยังไม่มีการส่งข้อความหาบอท\n\n📌 วิธีทำให้บอทเห็นแชท:\n1. กด Start ในแชท @Krit_Gold_bot หรือ\n2. ดึงบอทเข้ากลุ่มแล้วพิมพ์ข้อความอะไรก็ได้ 1 ข้อความ\n3. แล้วกลับมากดปุ่มนี้ใหม่อีกครั้ง');
                    }
                } else {
                    await showAppModal('alert', 'ยังไม่พบข้อความ', 'ยังไม่มีข้อความส่งเข้ามาในบอท\n\n📌 วิธีทำให้บอทเห็นแชท:\n1. เข้าแชท @Krit_Gold_bot ใน Telegram แล้วกดปุ่ม Start\n(หรือถ้าเป็นกลุ่ม ให้ดึงบอทเข้ากลุ่มแล้วส่งข้อความในกลุ่ม 1 ข้อความ)\n2. จากนั้นกดปุ่ม "ดึง Chat ID อัตโนมัติ" อีกครั้ง');
                }
            } catch (e) {
                console.error(e);
                await showAppModal('alert', 'เกิดข้อผิดพลาด', 'ไม่สามารถเชื่อมต่อ Telegram ได้: ' + e.message);
            } finally {
                detectingTelegramChat.value = false;
            }
        };

        const testTelegramNotify = async () => {
            if (!telegramBotToken.value || !telegramChatId.value) {
                await showAppModal('alert', 'แจ้งเตือน', 'กรุณากรอก Bot Token และ Chat ID ให้ครบถ้วน');
                return;
            }
            testingTelegram.value = true;
            try {
                const res = await fetch('/api/telegram_notify', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        token: telegramBotToken.value,
                        chatId: telegramChatId.value,
                        message: '✅ ทดสอบการเชื่อมต่อ Telegram Bot จากระบบ Krit-Gold สำเร็จ!\nระบบแจ้งเตือน Telegram พร้อมใช้งานแล้ว 🪙✨'
                    })
                });
                const data = await res.json();
                if (res.ok && data.ok) {
                    await showAppModal('alert', 'สำเร็จ 🎉', 'ส่งข้อความทดสอบเข้า Telegram เรียบร้อยแล้ว! กรุณาตรวจสอบใน Telegram');
                } else {
                    await showAppModal('alert', 'เกิดข้อผิดพลาด', 'ส่งไม่สำเร็จ: ' + (data.description || res.statusText));
                }
            } catch (e) {
                console.error(e);
                await showAppModal('alert', 'เกิดข้อผิดพลาด', 'ไม่สามารถส่งข้อความได้: ' + e.message);
            } finally {
                testingTelegram.value = false;
            }
        };

        const sendTelegramNotify = async (message) => {
            if (!telegramBotToken.value || !telegramChatId.value) return;
            try {
                const res = await fetch('/api/telegram_notify', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        token: telegramBotToken.value,
                        chatId: telegramChatId.value,
                        message: message
                    })
                });
                if (!res.ok) {
                    const errData = await res.json().catch(() => ({}));
                    console.warn('Telegram Notify Failed:', res.status, errData);
                }
            } catch (e) {
                console.error('Telegram Notify Error:', e);
            }
        };


        const sendAppNotification = async (message) => {
            const tasks = [];
            if (telegramBotToken.value && telegramChatId.value) {
                tasks.push(sendTelegramNotify(message));
            }
            if (tasks.length > 0) {
                await Promise.allSettled(tasks);
            }
        };

        const autoSaveSettings = async () => {
            if (isEmployee.value) return; // Employees should not auto-save, they must use the save button
            await supabase.from('global_settings').upsert([
                { key: 'silver_deduction', value: Number(silverDeduction.value) || 0 },
                { key: 'use_silver_deduction', value: useSilverDeduction.value ? 1 : 0 },
                { key: 'manual_silver_price', value: Number(manualSilverPrice.value) || 0 },
                { key: 'use_manual_silver_price', value: useManualSilverPrice.value ? 1 : 0 },
                { key: 'silver_premium_amount_vip', value: Number(silverPremiumAmountVip.value) || 0 },
                { key: 'silver_premium_amount_vvip', value: Number(silverPremiumAmountVvip.value) || 0 },
                { key: 'silver_premium_amount_network', value: Number(silverPremiumAmountNetwork.value) || 0 },
                { key: 'silver_premium_amount_network_vip', value: Number(silverPremiumAmountNetworkVip.value) || 0 },
                { key: 'silver_premium_amount_network_vvip', value: Number(silverPremiumAmountNetworkVvip.value) || 0 },
                { key: 'network_gold_amount_25_49', value: Number(networkGoldPremiumAmount_25_49.value) || 0 },
                { key: 'network_gold_percent_25_49', value: Number(networkGoldPremiumPercent_25_49.value) || 0 },
                { key: 'network_gold_amount_50_100', value: Number(networkGoldPremiumAmount_50_100.value) || 0 },
                { key: 'network_gold_percent_50_100', value: Number(networkGoldPremiumPercent_50_100.value) || 0 },
                { key: 'network_vip_gold_amount_25_49', value: Number(networkVipGoldPremiumAmount_25_49.value) || 0 },
                { key: 'network_vip_gold_percent_25_49', value: Number(networkVipGoldPremiumPercent_25_49.value) || 0 },
                { key: 'network_vip_gold_amount_50_100', value: Number(networkVipGoldPremiumAmount_50_100.value) || 0 },
                { key: 'network_vip_gold_percent_50_100', value: Number(networkVipGoldPremiumPercent_50_100.value) || 0 },
                { key: 'network_vvip_gold_amount_25_49', value: Number(networkVvipGoldPremiumAmount_25_49.value) || 0 },
                { key: 'network_vvip_gold_percent_25_49', value: Number(networkVvipGoldPremiumPercent_25_49.value) || 0 },
                { key: 'network_vvip_gold_amount_50_100', value: Number(networkVvipGoldPremiumAmount_50_100.value) || 0 },
                { key: 'network_vvip_gold_percent_50_100', value: Number(networkVvipGoldPremiumPercent_50_100.value) || 0 }
            ]);
            fetchPrices();
        };

        const saveSilverSettings = async () => {
            if (isEmployee.value) {
                if (isSilverPriceSetToday.value) {
                    await showAppModal('alert', 'ไม่สามารถตั้งค่าได้', 'พนักงานสามารถตั้งราคาซิลเวอร์ได้ 1 ครั้งต่อวันเท่านั้น');
                    return;
                }
                const todayStr = new Date().toLocaleDateString('en-CA');
                const todayNum = parseInt(todayStr.replace(/-/g, ''));

                saving.value = true;
                const { error } = await supabase.from('global_settings').upsert([
                    { key: 'manual_silver_price', value: Number(manualSilverPrice.value) || 0 },
                    { key: 'use_manual_silver_price', value: useManualSilverPrice.value ? 1 : 0 },
                    { key: 'employee_last_silver_update', value: todayNum }
                ]);

                if (error) {
                    saving.value = false;
                    await showAppModal('alert', 'เกิดข้อผิดพลาด', 'ไม่สามารถบันทึกได้: ' + error.message);
                    return;
                }

                employeeLastSilverUpdate.value = todayNum;
                saving.value = false;
                await showAppModal('alert', 'สำเร็จ', 'พนักงานอัพเดทราคาซิลเวอร์ประจำวันสำเร็จ');
            } else {
                // Admin manually saves
                saving.value = true;
                await autoSaveSettings();
                saving.value = false;
                await showAppModal('alert', 'สำเร็จ', 'บันทึกการตั้งค่าราคาซิลเวอร์สำเร็จ');
            }
            fetchPrices();
        };

        let autoSaveTimeout;
        watch([
            silverDeduction, useSilverDeduction, manualSilverPrice, useManualSilverPrice,
            silverPremiumAmountVip, silverPremiumAmountVvip, silverPremiumAmountNetwork, silverPremiumAmountNetworkVip, silverPremiumAmountNetworkVvip,
            networkGoldPremiumAmount_25_49, networkGoldPremiumPercent_25_49,
            networkGoldPremiumAmount_50_100, networkGoldPremiumPercent_50_100,
            networkVipGoldPremiumAmount_25_49, networkVipGoldPremiumPercent_25_49,
            networkVipGoldPremiumAmount_50_100, networkVipGoldPremiumPercent_50_100,
            networkVvipGoldPremiumAmount_25_49, networkVvipGoldPremiumPercent_25_49,
            networkVvipGoldPremiumAmount_50_100, networkVvipGoldPremiumPercent_50_100
        ], () => {
            clearTimeout(autoSaveTimeout);
            autoSaveTimeout = setTimeout(() => {
                autoSaveSettings();
            }, 500);
        });

        const searchOldCustomers = async () => {
            if (!customerSearchQuery.value) return;
            customerSearchAttempted.value = false;

            const { data, error } = await supabase
                .from('transactions')
                .select('id_card, customer_name')
                .or(`customer_name.ilike.%${customerSearchQuery.value}%,id_card.ilike.%${customerSearchQuery.value}%`)
                // Allow empty id_card, order by newest
                .order('created_at', { ascending: false });

            customerSearchAttempted.value = true;
            if (data) {
                const unique = [];
                const seen = new Set();
                for (const item of data) {
                    if (item.id_card === 'INTERNAL_MELT' || (item.customer_name && item.customer_name.includes('หลอมภายใน'))) continue;
                    const uniqueKey = (item.id_card && item.id_card.trim() !== '') ? item.id_card : item.customer_name;
                    if (!seen.has(uniqueKey) && item.customer_name) {
                        seen.add(uniqueKey);
                        unique.push({ ...item, selectedTier: 'vip' });
                    }
                }
                adminCustomerSearchResults.value = unique.slice(0, 10);
            } else {
                adminCustomerSearchResults.value = [];
            }
        };

        const addCustomerTier = async (customer) => {
            if (!customer.customer_name || customer.customer_name.trim() === '') {
                await showAppModal('alert', 'ไม่สามารถเพิ่มได้', 'ลูกค้าจำเป็นต้องมีชื่อ');
                return;
            }

            let finalIdCard = customer.id_card;
            if (!finalIdCard || finalIdCard.trim() === '') {
                finalIdCard = 'NO_ID_' + customer.customer_name.trim();
            }

            const { error } = await supabase.from('customers').upsert({
                id_card: finalIdCard,
                customer_name: customer.customer_name,
                tier: customer.selectedTier
            });
            if (!error) {
                await showAppModal('alert', 'สำเร็จ', 'เพิ่มลูกค้าเรียบร้อยแล้ว');
                adminCustomerSearchResults.value = adminCustomerSearchResults.value.filter(c => c.id_card !== customer.id_card);
                await loadPremiumCustomers();
            } else {
                await showAppModal('alert', 'เกิดข้อผิดพลาด', 'เกิดข้อผิดพลาดในการบันทึก');
            }
        };

        const removeCustomerTier = async (id_card) => {
            if (!(await showAppModal('confirm', 'ยืนยัน', 'ยืนยันการลบลูกค้ารายนี้ออกจาก VIP/VVIP?'))) return;
            const { error } = await supabase.from('customers').delete().eq('id_card', id_card);
            if (!error) {
                await loadPremiumCustomers();
            }
        };

        const loadPremiumCustomers = async () => {
            const { data } = await supabase.from('customers')
                .select('*')
                .in('tier', ['vip', 'vvip', 'network', 'network_vip', 'network_vvip'])
                .order('updated_at', { ascending: false });
            if (data) {
                premiumCustomersList.value = data;
            }
        };

        const loadTransactions = async () => {
            loadingTransactions.value = true;
            selectedTransactions.value = [];

            const startDt = new Date(`${filter.value.startDate}T${filter.value.startTime}:00`);
            const endDt = new Date(`${filter.value.endDate}T${filter.value.endTime}:59`);

            let query = supabase
                .from('transactions')
                .select('*')
                .gte('created_at', startDt.toISOString())
                .lte('created_at', endDt.toISOString())
                .order('created_at', { ascending: false });

            if (filter.value.type.length > 0 && filter.value.type.length < 5) {
                query = query.in('type', filter.value.type);
            }

            if (filter.value.search.trim()) {
                const s = `%${filter.value.search.trim()}%`;
                query = query.or(`customer_name.ilike.${s},phone.ilike.${s},id_card.ilike.${s}`);
            }

            if (filter.value.purityRange.length > 0) {
                const orConditions = [];
                if (filter.value.purityRange.includes('low')) orConditions.push('percent.lt.30');
                if (filter.value.purityRange.includes('mid')) orConditions.push('and(percent.gte.30,percent.lt.99)');
                if (filter.value.purityRange.includes('high')) orConditions.push('percent.gte.99');

                if (orConditions.length > 0) {
                    query = query.or(orConditions.join(','));
                }
            }

            const { data, error } = await query;

            if (data) {
                // กรองรายการที่ไม่ใช่บิลรับซื้อจากลูกค้าจริง (เช่น รายการแปลงสต็อกหลอมรวมภายในร้าน)
                const customerData = data.filter(t => {
                    const isInternal = t.id_card === 'INTERNAL_MELT' ||
                        t.phone === 'INTERNAL' ||
                        (typeof t.customer_name === 'string' && t.customer_name.includes('หลอมภายใน')) ||
                        (typeof t.details === 'string' && t.details.startsWith('หลอมจากทองรูปพรรณ'));
                    return !isInternal;
                });

                transactions.value = customerData.map(t => {
                    const fixUrl = (url) => {
                        if (!url || url === 'null' || url === 'undefined' || typeof url !== 'string') return null;
                        if (url.startsWith('data:')) return url;
                        try {
                            const urlObj = new URL(url);
                            const match = urlObj.pathname.match(/\/storage\/v1\/object\/public\/(.*)/);
                            if (match && match[1]) {
                                return `${supabaseUrl}/storage/v1/object/public/${match[1]}`;
                            }
                            return url;
                        } catch (e) {
                            if (url.includes('storage/v1/object/public/')) {
                                const match = url.match(/\/storage\/v1\/object\/public\/(.*)/);
                                if (match && match[1]) return `${supabaseUrl}/storage/v1/object/public/${match[1]}`;
                            }
                            if (url.startsWith('transaction_assets/')) {
                                return `${supabaseUrl}/storage/v1/object/public/${url}`;
                            }
                            return `${supabaseUrl}/storage/v1/object/public/transaction_assets/${url}`;
                        }
                    };
                    t.signature = fixUrl(t.signature);
                    t.id_card_photo = fixUrl(t.id_card_photo);
                    t.photo = fixUrl(t.photo);
                    return t;
                });
            } else {
                transactions.value = [];
            }
            loadingTransactions.value = false;
        };

        const preloadImage = (url) => {
            return new Promise((resolve) => {
                if (!url || url.startsWith('data:')) {
                    resolve();
                    return;
                }
                const img = new Image();
                img.onload = () => resolve();
                img.onerror = () => resolve();
                img.src = url;
            });
        };

        const reprintGroup = async (g, clearAfter = false) => {
            const backupBillItems = [...billItems.value];
            const backupCalcForm = { ...calcForm.value };
            const backupTransferAmount = transferAmount.value;
            const backupSignature = lastSignature.value;

            pauseCustomerWatch = true;

            const effectiveIdCard = g.id_card || (g.items && g.items[0] && g.items[0].id_card) || '';
            let customerTier = 'normal';

            if (checkIsMerchant(g.customer_name, effectiveIdCard, null)) {
                customerTier = 'vip';
            }

            if (g.customer_name || effectiveIdCard) {
                try {
                    let query = supabase.from('customers').select('tier');
                    if (effectiveIdCard && effectiveIdCard.trim() !== '' && !effectiveIdCard.startsWith('NO_ID_')) {
                        query = query.eq('id_card', effectiveIdCard.trim());
                    } else if (g.customer_name) {
                        query = query.eq('customer_name', g.customer_name.trim());
                    }
                    const { data } = await query;
                    if (data && data.length > 0) {
                        const vip = data.find(c => ['vip', 'vvip', 'network', 'network_vip', 'network_vvip'].includes(c.tier));
                        if (vip) {
                            customerTier = vip.tier;
                        }
                    }
                } catch (err) {
                    console.error("Error fetching customer tier for reprint:", err);
                }
            }

            const mappedItems = g.items.map(t => {
                const itemIsMerchant = checkIsMerchant(t.customer_name || g.customer_name, t.id_card || effectiveIdCard, customerTier);
                const weight = parseFloat(t.weight) || 0;
                const netPrice = parseFloat(t.net_price) || 0;
                const basePrice = parseFloat(t.base_price) || 0;
                const premium = parseFloat(t.premium_amount) || 0;
                const percent = parseFloat(t.percent) || 0;
                let perGram = weight > 0 ? (netPrice / weight) : 0;
                // Removed misleading recalculation so it correctly reflects the saved net price
                return {
                    id: t.id,
                    type: t.type,
                    weight: weight,
                    percent: percent,
                    basePrice: basePrice,
                    premium: premium,
                    netPrice: netPrice,
                    isMerchant: itemIsMerchant,
                    customerTier: customerTier,
                    customerName: t.customer_name || g.customer_name,
                    idCard: t.id_card || effectiveIdCard,
                    per_gram: perGram
                };
            });

            // เรียงลำดับรายการสำหรับพิมพ์บิลย้อนหลัง: ทองขึ้นก่อน เงินอยู่ข้างล่าง
            mappedItems.sort((a, b) => {
                const aIsSilver = a.type === 'silver' ? 1 : 0;
                const bIsSilver = b.type === 'silver' ? 1 : 0;
                return aIsSilver - bIsSilver;
            });

            billItems.value = mappedItems;

            calcForm.value.customerName = g.customer_name || '';
            calcForm.value.phone = g.phone || '';
            calcForm.value.idCard = effectiveIdCard;
            calcForm.value.address = g.address || '';
            calcForm.value.createdAt = g.created_at || null;
            calcForm.value.customerTier = customerTier;

            transferAmount.value = g.items.reduce((sum, t) => sum + (parseFloat(t.transfer_amount) || 0), 0);
            lastSignature.value = g.signature ? fixUrl(g.signature) : null;

            await nextTick();
            await preloadImage(lastSignature.value);

            setTimeout(() => {
                let restored = false;
                const restoreData = () => {
                    if (restored) return;
                    restored = true;
                    window.removeEventListener('afterprint', restoreData);
                    document.removeEventListener('click', restoreData);
                    document.removeEventListener('touchstart', restoreData);

                    // ALWAYS clear the form. Never restore backup data.
                    billItems.value = [];
                    transferAmount.value = 0;
                    resetForm();
                    clearSignature();
                    removePhoto();

                    // Double ensure Vue reactivity queue is flushed
                    setTimeout(() => {
                        resetForm();
                        clearSignature();
                        removePhoto();
                        pauseCustomerWatch = false;
                    }, 500);
                };

                window.addEventListener('afterprint', restoreData);
                const mql = window.matchMedia('print');
                const mqlListener = (e) => {
                    if (!e.matches) {
                        restoreData();
                        mql.removeEventListener('change', mqlListener);
                    }
                };
                mql.addEventListener('change', mqlListener);

                const focusHandler = () => {
                    restoreData();
                    window.removeEventListener('focus', focusHandler);
                };
                setTimeout(() => {
                    window.addEventListener('focus', focusHandler);
                    // iOS fallback: user interacting with page means print dialog is closed
                    document.addEventListener('click', restoreData);
                    document.addEventListener('touchstart', restoreData);
                }, 1000);

                window.print();

                // Fallback for mobile
                setTimeout(restoreData, 15000);
            }, 200); // Already preloaded, short delay for layout
        };

        const reprintLatestReceipt = async () => {
            try {
                // Fetch the latest 20 transactions (to capture the whole bill, excluding internal records)
                const { data, error } = await supabase
                    .from('transactions')
                    .select('*')
                    .order('created_at', { ascending: false })
                    .limit(20);

                if (error) throw error;
                const customerData = (data || []).filter(t => 
                    t.id_card !== 'INTERNAL_MELT' && 
                    t.phone !== 'INTERNAL' &&
                    !(typeof t.customer_name === 'string' && t.customer_name.includes('หลอมภายใน')) &&
                    !(typeof t.details === 'string' && t.details.startsWith('หลอมจากทองรูปพรรณ'))
                );
                if (customerData.length === 0) {
                    await showAppModal('alert', 'ไม่พบข้อมูล', 'ไม่มีรายการล่าสุดให้ปริ้นย้อนหลัง');
                    return;
                }

                // Group them exactly like groupedTransactions
                const groups = {};
                customerData.forEach(t => {
                    const dateKey = t.created_at ? t.created_at.substring(0, 19) : 'unknown';
                    const key = `${dateKey}_${t.customer_name || 'noname'}_${t.phone || 'nophone'}`;

                    if (!groups[key]) {
                        groups[key] = {
                            key: key,
                            ids: [],
                            created_at: t.created_at,
                            customer_name: t.customer_name,
                            phone: t.phone,
                            id_card: t.id_card || '',
                            address: t.address,
                            signature: t.signature,
                            photo: t.photo,
                            id_card_photo: t.id_card_photo,
                            items: [],
                            net_price: 0
                        };
                    } else {
                        if (t.id_card && !groups[key].id_card) groups[key].id_card = t.id_card;
                        if (t.signature) groups[key].signature = t.signature;
                        if (t.photo) groups[key].photo = t.photo;
                        if (t.id_card_photo) groups[key].id_card_photo = t.id_card_photo;
                    }
                    groups[key].ids.push(t.id);
                    groups[key].items.push(t);
                    groups[key].net_price += parseFloat(t.net_price) || 0;
                });

                const groupList = Object.values(groups).sort((a, b) => new Date(b.created_at) - new Date(a.created_at));

                if (groupList.length > 0) {
                    await reprintGroup(groupList[0], true);
                }
            } catch (err) {
                console.error("Error reprinting latest receipt:", err);
                await showAppModal('alert', 'เกิดข้อผิดพลาด', 'ไม่สามารถปริ้นย้อนหลังได้: ' + err.message);
            }
        };

        const editTrxModal = ref({
            show: false,
            id: null,
            customer_name: '',
            phone: '',
            id_card: '',
            customerTier: 'normal',
            isMerchant: false,
            type: 'tong_lom',
            base_price: 0,
            premium_amount: 0,
            percent: 0,
            weight: 0,
            net_price: 0,
            original_net_price: 0,
            per_gram: 0
        });

        const calculateEditTrxNetPrice = () => {
            const tForm = editTrxModal.value;
            if (tForm.type === 'silver' && tForm.percent) {
                tForm.percent = Math.floor(Number(tForm.percent));
            } else if (tForm.customerTier === 'network_vvip' && tForm.percent) {
                if (tForm.type === 'tong_lom') {
                    tForm.percent = Math.floor(Number(tForm.percent));
                } else {
                    tForm.percent = Math.floor(Number(tForm.percent) * 10) / 10;
                }
            }
            if (tForm.type === 'tong_roop' && (!tForm.percent || tForm.percent <= 0)) {
                tForm.percent = 96.00;
            }
            const w = Number(tForm.weight) || 0;
            const p = Number(tForm.percent) || 0;
            const base = Number(tForm.base_price) || 0;
            const premium = Number(tForm.premium_amount) || 0;
            let net = 0;
            let perGram = 0;

            const gp = Math.floor(base);

            if (tForm.type === 'tong_lom') {
                const perGramBase = floor2((gp + premium) * 0.0656);
                perGram = floor2(perGramBase * (p / 100));
                net = floor2(perGram * w);
            } else if (tForm.type === 'tong_roop') {
                const baseAfterPercent = floor2(gp * (p / 100));
                perGram = floor2(baseAfterPercent * 0.0656);
                net = floor2(perGram * w);
            } else if (tForm.type === 'redeem') {
                const baseAfterPercent = floor2(gp * 0.95);
                perGram = floor2(baseAfterPercent * 0.0656);
                net = floor2(perGram * w);
            } else if (tForm.type === 'tong_tang') {
                perGram = floor2((gp - 300) * 0.0656);
                net = floor2(perGram * w);
            } else if (tForm.type === 'silver') {
                const sp = Number(base) || 0;
                const isMerchant = tForm.isMerchant || checkIsMerchant(tForm.customer_name, tForm.id_card, tForm.customerTier);
                if (isMerchant) {
                    const rawPerGram = ((sp + premium) / 1000) * (p / 100);
                    perGram = floor2(rawPerGram);
                    net = floor2(perGram * w);
                } else {
                    const basePerGram = Math.floor((sp + premium) / 1000);
                    perGram = Math.floor(basePerGram * (p / 100));
                    net = Math.floor(perGram * w);
                }
            }

            tForm.per_gram = perGram;
            tForm.net_price = floor2(Math.max(0, net));
        };

        const onEditCustomerName = () => {
            const tForm = editTrxModal.value;
            tForm.isMerchant = checkIsMerchant(tForm.customer_name, tForm.id_card, tForm.customerTier);
            calculateEditTrxNetPrice();
        };

        const onEditTrxNetPrice = () => {
            const tForm = editTrxModal.value;
            const w = Number(tForm.weight) || 0;
            if (w > 0) {
                const isMerchant = tForm.isMerchant || checkIsMerchant(tForm.customer_name, tForm.id_card, tForm.customerTier);
                if (isMerchant || tForm.type !== 'silver') {
                    tForm.per_gram = floor2(Number(tForm.net_price) / w);
                } else {
                    tForm.per_gram = Math.floor(Number(tForm.net_price) / w);
                }
            }
        };

        const onEditBasePrice = () => {
            const tForm = editTrxModal.value;
            const p = Number(tForm.percent) || 0;
            const base = Number(tForm.base_price) || 0;

            if (tForm.type === 'tong_lom') {
                let activePremium = premiums.value.find(pr => Math.floor(p) >= pr.range_min && Math.floor(p) <= pr.range_max);
                if (activePremium) {
                    if (activePremium.premium_type === 'percent') {
                        tForm.premium_amount = Math.floor(Math.floor(base) * (Number(activePremium.premium_percent) / 100));
                    }
                }
            }
            calculateEditTrxNetPrice();
        };

        const editTransaction = async (t) => {
            const parsedPercent = parseFloat(t.percent);
            let customerTier = t.customer_tier || t.tier || 'normal';
            let isMerchant = checkIsMerchant(t.customer_name, t.id_card, customerTier);

            if (!isMerchant && (t.id_card || t.customer_name)) {
                try {
                    let query = supabase.from('customers').select('tier');
                    if (t.id_card && t.id_card.trim() !== '' && !t.id_card.startsWith('NO_ID_')) {
                        query = query.eq('id_card', t.id_card.trim());
                    } else if (t.customer_name) {
                        query = query.ilike('customer_name', t.customer_name.trim());
                    }
                    const { data } = await query;
                    if (data && data.length > 0) {
                        const vip = data.find(c => ['vip', 'vvip', 'network', 'network_vip', 'network_vvip'].includes(c.tier));
                        if (vip) {
                            customerTier = vip.tier;
                            isMerchant = true;
                        }
                    }
                } catch (err) {
                    console.error("Error looking up customer tier for edit:", err);
                }
            }

            editTrxModal.value = {
                show: true,
                id: t.id,
                customer_name: t.customer_name || '',
                phone: t.phone || '',
                id_card: t.id_card || '',
                customerTier: customerTier,
                isMerchant: isMerchant,
                type: t.type || 'tong_lom',
                base_price: parseFloat(t.base_price) || 0,
                premium_amount: parseFloat(t.premium_amount) || 0,
                percent: (parsedPercent > 0) ? parsedPercent : (t.type === 'tong_roop' ? 96.00 : 0),
                weight: parseFloat(t.weight) || 0,
                net_price: parseFloat(t.net_price) || 0,
                original_net_price: parseFloat(t.net_price) || 0,
                per_gram: 0
            };

            calculateEditTrxNetPrice();
        };

        const saveEditTransaction = async () => {
            const tForm = editTrxModal.value;
            const diffAmount = tForm.original_net_price - tForm.net_price;

            let savePercent = Number(tForm.percent) || 0;
            if (tForm.type === 'silver') {
                savePercent = Math.floor(savePercent);
            } else if (tForm.customerTier === 'network_vvip') {
                if (tForm.type === 'tong_lom') {
                    savePercent = Math.floor(savePercent);
                } else {
                    savePercent = Math.floor(savePercent * 10) / 10;
                }
            }
            if (['redeem', 'tong_tang'].includes(tForm.type)) {
                savePercent = 96.5;
            }

            let savePremium = Number(tForm.premium_amount) || 0;
            if (tForm.type !== 'tong_lom' && tForm.type !== 'silver') {
                savePremium = 0;
            }

            const basePrice = Number(tForm.base_price) || 0;
            const weight = Number(tForm.weight) || 0;
            const netPrice = Number(tForm.net_price) || 0;

            const { error } = await supabase.from('transactions').update({
                customer_name: tForm.customer_name,
                phone: tForm.phone,
                type: tForm.type,
                base_price: basePrice,
                premium_amount: savePremium,
                weight: weight,
                percent: savePercent,
                net_price: netPrice
            }).eq('id', tForm.id);

            if (!error) {
                if (diffAmount !== 0) {
                    await restoreDrawerBalance(diffAmount, tForm.id);
                }
                loadTransactions();
                loadDeliveryData(); // Refresh stock
                editTrxModal.value.show = false;
            } else {
                await showAppModal('alert', 'เกิดข้อผิดพลาด', error.message);
            }
        };

        const deleteTransaction = async (id) => {
            if (await showAppModal('confirm', 'ยืนยันการลบ', 'ยืนยันการลบรายการนี้ใช่หรือไม่?')) {
                const deleteAssets = await showAppModal('confirm', 'ลบภาพส่วนตัว', 'คุณต้องการลบภาพบัตรประชาชนและภาพลายเซ็นออกจากระบบด้วยหรือไม่?\n\n(กด ใช่ เพื่อลบรูปด้วย / กด ไม่ เพื่อเก็บรูปไว้)', [], 'ใช่', 'ไม่');
                // Fetch the transaction to get net_price, transfer_amount, created_at
                const { data: trx } = await supabase.from('transactions').select('id, net_price, transfer_amount, created_at').eq('id', id).single();

                let cashRefund = 0;
                let exactToRestore = null;
                let historyNote = '';

                if (trx && trx.net_price) {
                    const transferPart = Number(trx.transfer_amount || 0);
                    cashRefund = Number(trx.net_price) - transferPart;
                    if (cashRefund > 0) {
                        const deductionLog = await findBillDeductionLog([id], trx.created_at, cashRefund);
                        const extracted = extractBanknotesFromLog(deductionLog);
                        if (extracted && extracted.totalAmount === cashRefund) {
                            exactToRestore = extracted.toRestore;
                            const lines = extracted.breakdown.map(b => `• ${b.label}: ${b.count} ${b.label.includes('เหรียญ') ? 'เหรียญ' : 'ใบ'} (${formatCurrency(b.count * b.val)} บาท)`);
                            historyNote = `\n\n💵 ประวัติการจ่ายเงินสดของรายการนี้:\n${lines.join('\n')}\n\n✓ ระบบจะคืนเงินเข้าลิ้นชักตรงตามรายการแบงก์ที่จ่ายจริงข้างต้น`;
                        } else {
                            historyNote = `\n\n(ไม่พบประวัติการตัดแบงก์ของรายการนี้ ระบบจะคำนวณคืนตามมูลค่า)`;
                        }
                    }
                }

                let shouldRestoreCash = false;
                if (cashRefund > 0) {
                    const confirmMsg = `คุณต้องการคืนเงินสดจำนวน ${formatCurrency(cashRefund)} บาท เข้าลิ้นชักหรือไม่?${historyNote}\n\n(กดยกเลิก หากรายการนี้จ่ายเป็นเงินโอนและไม่ต้องการคืนเงินเข้าลิ้นชัก)`;
                    shouldRestoreCash = await showAppModal('confirm', 'คืนเงินเข้าลิ้นชัก', confirmMsg, [], 'คืนเงินเข้าลิ้นชัก', 'ไม่คืนเงิน');
                }

                // Delete assets from storage first
                await deleteTransactionAssets(id, deleteAssets);
                const { error } = await supabase.from('transactions').delete().eq('id', id);
                if (!error) {
                    if (shouldRestoreCash && cashRefund > 0) {
                        await restoreDrawerBalance(cashRefund, id, exactToRestore);
                    }
                    loadTransactions();
                } else {
                    await showAppModal('alert', 'ผิดพลาด', 'เกิดข้อผิดพลาดในการลบ: ' + error.message);
                }
            }
        };

        const deleteGroup = async (g) => {
            const ids = g.items.map(t => t.id);
            if (await showAppModal('confirm', 'ยืนยันการลบ', `ยืนยันการลบบิลนี้ (${g.items.length} รายการ) ใช่หรือไม่?`)) {
                const deleteAssets = await showAppModal('confirm', 'ลบภาพส่วนตัว', 'คุณต้องการลบภาพบัตรประชาชนและภาพลายเซ็นออกจากระบบด้วยหรือไม่?\n\n(กด ใช่ เพื่อลบรูปด้วย / กด ไม่ เพื่อเก็บรูปไว้)', [], 'ใช่', 'ไม่');

                // Fetch the transaction to get net_price, transfer_amount, created_at
                const { data: trxs } = await supabase.from('transactions').select('id, net_price, transfer_amount, created_at').in('id', ids);

                let totalRefund = 0;
                if (trxs && trxs.length > 0) {
                    trxs.forEach(trx => {
                        const transferPart = Number(trx.transfer_amount || 0);
                        const cashRefund = Number(trx.net_price) - transferPart;
                        if (cashRefund > 0) totalRefund += cashRefund;
                    });
                } else if (g.net_price) {
                    const transferPart = g.items.reduce((sum, t) => sum + (Number(t.transfer_amount) || 0), 0);
                    const cashRefund = Number(g.net_price) - transferPart;
                    if (cashRefund > 0) totalRefund += cashRefund;
                }

                // Look up deduction history from drawer_logs BEFORE deleting
                let exactToRestore = null;
                let historyNote = '';
                if (totalRefund > 0) {
                    const deductionLog = await findBillDeductionLog(ids, g.created_at, totalRefund);
                    const extracted = extractBanknotesFromLog(deductionLog);
                    if (extracted && extracted.totalAmount === totalRefund) {
                        exactToRestore = extracted.toRestore;
                        const lines = extracted.breakdown.map(b => `• ${b.label}: ${b.count} ${b.label.includes('เหรียญ') ? 'เหรียญ' : 'ใบ'} (${formatCurrency(b.count * b.val)} บาท)`);
                        historyNote = `\n\n💵 ประวัติการจ่ายเงินสดของบิลนี้:\n${lines.join('\n')}\n\n✓ ระบบจะคืนเงินเข้าลิ้นชักตรงตามรายการแบงก์ที่จ่ายจริงข้างต้น`;
                    } else {
                        historyNote = `\n\n(ไม่พบประวัติการตัดแบงก์ของบิลนี้ ระบบจะคำนวณคืนตามมูลค่า)`;
                    }
                }

                let shouldRestoreCash = false;
                if (totalRefund > 0) {
                    const confirmMsg = `คุณต้องการคืนเงินสดจำนวน ${formatCurrency(totalRefund)} บาท เข้าลิ้นชักหรือไม่?${historyNote}\n\n(กดยกเลิก หากรายการนี้จ่ายเป็นเงินโอนและไม่ต้องการคืนเงินเข้าลิ้นชัก)`;
                    shouldRestoreCash = await showAppModal('confirm', 'คืนเงินเข้าลิ้นชัก', confirmMsg, [], 'คืนเงินเข้าลิ้นชัก', 'ไม่คืนเงิน');
                }

                await deleteTransactionAssets(ids, deleteAssets);
                const { error } = await supabase.from('transactions').delete().in('id', ids);

                if (!error) {
                    if (shouldRestoreCash && totalRefund > 0) {
                        await restoreDrawerBalance(totalRefund, ids, exactToRestore);
                    }
                    loadTransactions();
                } else {
                    await showAppModal('alert', 'ผิดพลาด', 'เกิดข้อผิดพลาดในการลบ: ' + error.message);
                }
            }
        };

        const deleteSelected = async () => {
            if (selectedTransactions.value.length === 0) return;
            if (await showAppModal('confirm', 'ยืนยันการลบ', `ยืนยันการลบรายการที่เลือกจำนวน ${selectedTransactions.value.length} รายการ ใช่หรือไม่?`)) {
                const deleteAssets = await showAppModal('confirm', 'ลบภาพส่วนตัว', 'คุณต้องการลบภาพบัตรประชาชนและภาพลายเซ็นออกจากระบบด้วยหรือไม่?\n\n(กด ใช่ เพื่อลบรูปด้วย / กด ไม่ เพื่อเก็บรูปไว้)', [], 'ใช่', 'ไม่');
                loadingTransactions.value = true;

                // Fetch to get net prices and transfer amounts
                const { data: trxs } = await supabase.from('transactions').select('id, net_price, transfer_amount, created_at').in('id', selectedTransactions.value);
                const totalRefund = trxs ? trxs.reduce((sum, t) => {
                    const transferPart = Number(t.transfer_amount || 0);
                    const cashPart = (Number(t.net_price) || 0) - transferPart;
                    return sum + (cashPart > 0 ? cashPart : 0);
                }, 0) : 0;

                let shouldRestoreCash = false;
                if (totalRefund > 0) {
                    shouldRestoreCash = await showAppModal('confirm', 'คืนเงินเข้าลิ้นชัก', `คุณต้องการคืนเงินสดจำนวน ${formatCurrency(totalRefund)} บาท เข้าลิ้นชักหรือไม่?\n\n(กดยกเลิก หากรายการนี้จ่ายเป็นเงินโอนและไม่ต้องการคืนเงินเข้าลิ้นชัก)`, [], 'คืนเงินเข้าลิ้นชัก', 'ไม่คืนเงิน');
                }

                // Delete assets from storage first
                await deleteTransactionAssets(selectedTransactions.value, deleteAssets);
                const { error } = await supabase
                    .from('transactions')
                    .delete()
                    .in('id', selectedTransactions.value);

                if (!error) {
                    if (shouldRestoreCash && totalRefund > 0) {
                        await restoreDrawerBalance(totalRefund, selectedTransactions.value);
                    }
                    selectedTransactions.value = [];
                    await loadTransactions();
                } else {
                    await showAppModal('alert', 'ผิดพลาด', 'เกิดข้อผิดพลาดในการลบ: ' + error.message);
                    loadingTransactions.value = false;
                }
            }
        };

        const viewBillCashDetails = async (g) => {
            const ids = g.items.map(t => t.id);
            const transferTotal = g.items.reduce((s, t) => s + (Number(t.transfer_amount) || 0), 0);
            const cashTotal = Math.max(0, Number(g.net_price) - transferTotal);

            if (cashTotal <= 0) {
                await showAppModal('alert', 'การชำระเงิน', 'บิลนี้ชำระด้วยเงินโอนทั้งหมด (ไม่ได้จ่ายเป็นเงินสด)');
                return;
            }

            const deductionLog = await findBillDeductionLog(ids, g.created_at, cashTotal);
            const extracted = extractBanknotesFromLog(deductionLog);

            if (extracted && extracted.breakdown.length > 0) {
                const lines = extracted.breakdown.map(b => `• ${b.label}: ${b.count} ${b.label.includes('เหรียญ') ? 'เหรียญ' : 'ใบ'} (${formatCurrency(b.count * b.val)} บาท)`);
                await showAppModal('alert', `ประวัติการจ่ายเงินสด (บิล: ${g.customer_name || 'เงินสด'})`,
                    `ยอดเงินสดที่จ่าย: ${formatCurrency(cashTotal)} บาท\nเวลาที่บันทึก: ${formatDate(g.created_at)}\n\n💵 รายการแบงก์/เหรียญที่จ่ายออกจากลิ้นชัก:\n${lines.join('\n')}`
                );
            } else {
                await showAppModal('alert', `ประวัติการจ่ายเงินสด (บิล: ${g.customer_name || 'เงินสด'})`,
                    `ยอดเงินสดที่จ่าย: ${formatCurrency(cashTotal)} บาท\nเวลาที่บันทึก: ${formatDate(g.created_at)}\n\n(ไม่พบประวัติการตัดแบงก์จากลิ้นชักของบิลนี้ในระบบ อาจเป็นรายการที่บันทึกก่อนหน้าหรือจ่ายนอกระบบ)`
                );
            }
        };

        const exportCSV = () => {
            if (transactions.value.length === 0) return;

            let csvContent = 'วันที่,เวลา,ลูกค้า,เบอร์โทรศัพท์,ที่อยู่,ประเภทสินทรัพย์,เปอร์เซ็นต์/น้ำหนัก,ยอดสุทธิ (บาท)\n';

            transactions.value.forEach(t => {
                const dt = new Date(t.created_at);
                const dDate = dt.toLocaleDateString('th-TH');
                const dTime = dt.toLocaleTimeString('th-TH');

                const name = `"${t.customer_name || 'เงินสด'}"`;
                const phone = `"${t.phone || '-'}"`;
                const address = `"${t.address || '-'}"`;
                const type = `"${getTypeName(t.type)}"`;

                let detail = '-';
                if (t.type === 'tong_lom' || t.type === 'tong_roop') detail = `"${t.percent}% / ${t.weight} กรัม"`;
                else if (t.type === 'tong_tang' || t.type === 'silver') detail = `"${t.weight} กรัม"`;

                csvContent += `${dDate},${dTime},${name},${phone},${address},${type},${detail},${t.net_price}\n`;
            });

            // Add Total Row
            csvContent += `,,,,,รวมยอดสุทธิทั้งสิ้น (บาท),${transactionsTotal.value}\n`;

            const bom = new Uint8Array([0xEF, 0xBB, 0xBF]); // Add BOM for Excel UTF-8 representation
            const blob = new Blob([bom, csvContent], { type: 'text/csv;charset=utf-8;' });
            const link = document.createElement("a");
            const url = URL.createObjectURL(blob);
            link.setAttribute("href", url);
            const fileName = `KritGold_Sales_${filter.value.startDate}_to_${filter.value.endDate}.csv`;
            link.setAttribute("download", fileName);
            link.style.visibility = 'hidden';
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
        };

        const groupedTransactions = computed(() => {
            const groups = {};
            transactions.value.forEach(t => {
                const dateKey = t.created_at ? t.created_at.substring(0, 19) : 'unknown';
                const key = `${dateKey}_${t.customer_name || 'noname'}_${t.phone || 'nophone'}`;

                if (!groups[key]) {
                    groups[key] = {
                        key: key,
                        ids: [],
                        created_at: t.created_at,
                        customer_name: t.customer_name,
                        phone: t.phone,
                        id_card: t.id_card || '',
                        address: t.address,
                        signature: t.signature,
                        photo: t.photo,
                        id_card_photo: t.id_card_photo,
                        items: [],
                        net_price: 0
                    };
                } else {
                    if (t.id_card && !groups[key].id_card) groups[key].id_card = t.id_card;
                    if (t.signature) groups[key].signature = t.signature;
                    if (t.photo) groups[key].photo = t.photo;
                    if (t.id_card_photo) groups[key].id_card_photo = t.id_card_photo;
                }
                groups[key].ids.push(t.id);
                groups[key].items.push(t);
                groups[key].net_price += (Number(t.net_price) || 0);
            });
            // Sort by created_at descending
            const result = Object.values(groups).sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
            result.forEach(g => {
                g.items.sort((a, b) => {
                    const aIsSilver = a.type === 'silver' ? 1 : 0;
                    const bIsSilver = b.type === 'silver' ? 1 : 0;
                    return aIsSilver - bIsSilver;
                });
            });
            return result;
        });

        const toggleGroupSelection = (g, checked) => {
            if (checked) {
                g.ids.forEach(id => {
                    if (!selectedTransactions.value.includes(id)) {
                        selectedTransactions.value.push(id);
                    }
                });
            } else {
                selectedTransactions.value = selectedTransactions.value.filter(id => !g.ids.includes(id));
            }
        };

        const transactionsTotal = computed(() => {
            return transactions.value.reduce((sum, item) => sum + (Number(item.net_price) || 0), 0);
        });

        const totalWeight = computed(() => {
            return transactions.value.reduce((sum, item) => sum + (Number(item.weight) || 0), 0);
        });

        // Helper to convert Base64 to Blob and upload to Supabase Storage
        const uploadToBucket = async (base64Data, filename) => {
            if (!base64Data || !base64Data.includes('base64,')) return base64Data; // If already a URL or empty

            try {
                const parts = base64Data.split(';base64,');
                const contentType = parts[0].split(':')[1];
                const raw = window.atob(parts[1]);
                const rawLength = raw.length;
                const uInt8Array = new Uint8Array(rawLength);

                for (let i = 0; i < rawLength; ++i) {
                    uInt8Array[i] = raw.charCodeAt(i);
                }

                const blob = new Blob([uInt8Array], { type: contentType });
                const ext = contentType.split('/')[1] || 'jpg';
                const filePath = `assets/${Date.now()}_${filename}_${Math.random().toString(36).substring(7)}.${ext}`;

                const { data, error } = await supabase.storage
                    .from('transaction_assets')
                    .upload(filePath, blob, {
                        cacheControl: '3600',
                        upsert: false
                    });

                if (error) {
                    console.error('Supabase Storage Upload Error Details:', error);
                    throw error;
                }

                const { data: { publicUrl } } = supabase.storage
                    .from('transaction_assets')
                    .getPublicUrl(filePath);

                console.log(`Upload Success: ${filename} -> ${publicUrl}`);
                return publicUrl;
            } catch (err) {
                console.error(`Upload Failed for ${filename}:`, err);
                // Fallback to base64 but warn the developer
                return base64Data;
            }
        };

        const extractStoragePath = (url) => {
            if (!url || !url.includes('transaction_assets/')) return null;
            // Extract everything after 'transaction_assets/'
            const parts = url.split('transaction_assets/');
            if (parts.length < 2) return null;
            // The path might contain query params if it's a signed URL, but here it's public
            return parts[1].split('?')[0];
        };

        const deleteTransactionAssets = async (transactionIds, deletePersonalData = true) => {
            try {
                const ids = Array.isArray(transactionIds) ? transactionIds : [transactionIds];
                if (ids.length === 0) return;

                // Fetch the records to get asset URLs
                const { data: records, error } = await supabase
                    .from('transactions')
                    .select('id_card_photo, signature, photo')
                    .in('id', ids);

                if (error) {
                    console.error('Error fetching transactions for asset deletion:', error);
                    return;
                }

                if (!records || records.length === 0) return;

                const pathsToDelete = [];
                records.forEach(r => {
                    if (deletePersonalData) {
                        if (r.id_card_photo) {
                            const path = extractStoragePath(r.id_card_photo);
                            if (path) pathsToDelete.push(path);
                        }
                        if (r.signature) {
                            const path = extractStoragePath(r.signature);
                            if (path) pathsToDelete.push(path);
                        }
                    }
                    if (r.photo) {
                        const path = extractStoragePath(r.photo);
                        if (path) pathsToDelete.push(path);
                    }
                });

                if (pathsToDelete.length > 0) {
                    console.log('Deleting assets from storage:', pathsToDelete);
                    const { error: storageError } = await supabase.storage
                        .from('transaction_assets')
                        .remove(pathsToDelete);

                    if (storageError) {
                        console.error('Error deleting assets from storage:', storageError);
                    } else {
                        console.log('Successfully deleted assets from storage');
                    }
                }
            } catch (err) {
                console.error('Unexpected error in deleteTransactionAssets:', err);
            }
        };

        const openDrawer = async () => {
            try {
                const response = await fetch('http://localhost:8080/open_drawer', {
                    method: 'GET',
                    mode: 'cors',
                    cache: 'no-cache'
                });
                const result = await response.json();
                console.log('Drawer Trigger:', result);
            } catch (err) {
                console.error('Failed to open drawer:', err);
            }
        };

        const saveAndPrint = async () => {
            if (!isPrintReady.value) {
                if (billItems.value.length === 0) return;
                alert('กรุณากรอกข้อมูลที่จำเป็นให้ครบถ้วน (เบอร์โทร, รูปถ่ายสินค้า, ลายเซ็น)');
                return;
            }

            // Ensure gold items appear first, silver items appear below
            billItems.value.sort((a, b) => {
                const aIsSilver = a.type === 'silver' ? 1 : 0;
                const bIsSilver = b.type === 'silver' ? 1 : 0;
                return aIsSilver - bIsSilver;
            });

            // Capture signature
            if (signaturePad && !signaturePad.isEmpty()) {
                lastSignature.value = signaturePad.toDataURL();
            }

            let preDeductBalance = null;

            // Banknote breakdown calculation
            const getBanknoteBreakdown = (totalAmount, customBalance = null) => {
                let amount = Math.ceil(totalAmount);
                const breakdown = [];

                const denoms = [
                    { label: 'แบงก์ 1,000', key: 'b1000', val: 1000 },
                    { label: 'แบงก์ 500', key: 'b500', val: 500 },
                    { label: 'แบงก์ 100', key: 'b100', val: 100 },
                    { label: 'แบงก์ 50', key: 'b50', val: 50 },
                    { label: 'แบงก์ 20', key: 'b20', val: 20 },
                    { label: 'เหรียญ 10', key: 'c10', val: 10 },
                    { label: 'เหรียญ 5', key: 'c5', val: 5 },
                    { label: 'เหรียญ 1', key: 'c1', val: 1 }
                ];

                const useDrawer = isLoggedIn.value && (customBalance || drawerBalance.value);
                const balance = useDrawer ? { ...(customBalance || drawerBalance.value) } : null;

                let remaining = amount;
                for (const d of denoms) {
                    if (remaining >= d.val) {
                        const needed = Math.floor(remaining / d.val);
                        let take = needed;
                        if (useDrawer) {
                            take = Math.min(needed, balance[d.key] || 0);
                        }
                        if (take > 0) {
                            breakdown.push({
                                label: d.label,
                                val: d.val,
                                count: take
                            });
                            remaining -= (take * d.val);
                            if (useDrawer) {
                                balance[d.key] -= take;
                            }
                        }
                    }
                }

                if (remaining > 0) {
                    for (const d of denoms) {
                        if (remaining >= d.val) {
                            const needed = Math.floor(remaining / d.val);
                            breakdown.push({
                                label: d.label + ' (เงินสำรองนอกลิ้นชัก)',
                                val: d.val,
                                count: needed
                            });
                            remaining -= (needed * d.val);
                        }
                    }
                }

                return breakdown;
            };

            const paidCash = cashAmountToPay.value;
            const paidTransfer = transferAmount.value;

            let afterPrintExecuted = false;
            const handleAfterPrint = async () => {
                if (afterPrintExecuted) return;
                afterPrintExecuted = true;

                window.removeEventListener('afterprint', handleAfterPrint);

                // Clear all state immediately after print dialog closes
                // so the user can start the next queue right away
                billItems.value = [];
                transferAmount.value = 0;
                resetForm();
                clearSignature();
                removePhoto();

                if (currentPriceEditRequestId.value) {
                    supabase.from('price_edit_requests').update({ status: 'completed', updated_at: new Date().toISOString() }).eq('id', currentPriceEditRequestId.value).then(() => {
                        priceEditStatus.value = null;
                        currentPriceEditRequestId.value = null;
                    });
                }

                if (paidCash > 0) {
                    const breakdown = getBanknoteBreakdown(paidCash, preDeductBalance);
                    let msg = `บันทึกข้อมูลและพิมพ์บิลเรียบร้อยแล้ว!\n\n`;
                    msg += `ยอดเงินสดที่ต้องจ่ายลูกค้า: ${formatCurrency(paidCash)} บาท\n\n`;
                    msg += `กรุณาจ่ายเงินสดตามรายการดังนี้:\n`;
                    breakdown.forEach(item => {
                        msg += `- ${item.label}: ${item.count} ${item.label.includes('เหรียญ') ? 'เหรียญ' : 'ใบ'}\n`;
                    });

                    // Open the cash drawer immediately as the payment window is displayed (only if logged in)
                    if (isLoggedIn.value) {
                        openDrawer();
                    }

                    await showAppModal('alert', 'ตรวจสอบการจ่ายเงินสด', msg);
                } else if (paidTransfer > 0) {
                    await showAppModal('alert', 'เสร็จสิ้นการทำรายการ', `บันทึกข้อมูลและพิมพ์บิลเรียบร้อยแล้ว!\n\nยอดชำระผ่านการโอนทั้งหมด: ${formatCurrency(paidTransfer)} บาท`);
                }
            };

            const triggerPrint = async () => {
                await preloadImage(lastSignature.value);
                window.addEventListener('afterprint', handleAfterPrint);
                const mql = window.matchMedia('print');
                const mqlListener = (e) => {
                    if (!e.matches) {
                        handleAfterPrint();
                        mql.removeEventListener('change', mqlListener);
                    }
                };
                mql.addEventListener('change', mqlListener);

                // Fallback for mobile Safari where afterprint does not fire reliably.
                // Mobile Safari print dialog opens in a separate view, causing window to lose focus.
                const focusHandler = () => {
                    handleAfterPrint();
                    window.removeEventListener('focus', focusHandler);
                };

                const interactionHandler = () => {
                    handleAfterPrint();
                    document.removeEventListener('click', interactionHandler);
                    document.removeEventListener('touchstart', interactionHandler);
                };

                setTimeout(() => {
                    window.addEventListener('focus', focusHandler);
                    document.addEventListener('click', interactionHandler);
                    document.addEventListener('touchstart', interactionHandler);
                }, 1000);

                window.print();

                // Hard fallback
                setTimeout(() => {
                    handleAfterPrint();
                    document.removeEventListener('click', interactionHandler);
                    document.removeEventListener('touchstart', interactionHandler);
                }, 15000);
            };

            // If completely public guest (no login), just print without calling DB
            if (!isLoggedIn.value) {
                nextTick(() => {
                    triggerPrint();
                });
                return;
            }

            // Logged in (Employee or Admin): Save to DB first
            saving.value = true;

            try {
                // Upload assets to Bucket first (ONLY once per bill)
                const idCardUrl = calcForm.value.idCardPhoto ? await uploadToBucket(calcForm.value.idCardPhoto, 'id_card') : '';
                const productUrl = productPhoto.value ? await uploadToBucket(productPhoto.value, 'product') : null;
                const signatureUrl = lastSignature.value ? await uploadToBucket(lastSignature.value, 'signature') : null;

                let allocatedTransfer = 0;
                const billTimestamp = new Date().toISOString();
                const trData = billItems.value.map((item, idx) => {
                    let itemTransfer = 0;
                    if (billTotal.value > 0) {
                        if (idx === billItems.value.length - 1) {
                            itemTransfer = Number((transferAmount.value - allocatedTransfer).toFixed(2));
                        } else {
                            itemTransfer = Number(((item.netPrice / billTotal.value) * transferAmount.value).toFixed(2));
                            allocatedTransfer += itemTransfer;
                        }
                    }
                    return {
                        customer_name: item.customerName || 'เงินสด',
                        phone: item.phone || '',
                        id_card: item.idCard || '',
                        address: item.address || '',
                        // Save URLs only on the first row to optimize storage
                        id_card_photo: idx === 0 ? idCardUrl : '',
                        type: item.type,
                        base_price: item.basePrice,
                        premium_amount: item.premium,
                        percent: item.percent,
                        weight: item.weight,
                        net_price: item.netPrice,
                        transfer_amount: itemTransfer,
                        signature: idx === 0 ? signatureUrl : null,
                        photo: idx === 0 ? productUrl : null,
                        created_at: billTimestamp
                    };
                });

                const { data: insertedTrxs, error } = await supabase.from('transactions').insert(trData).select();
                if (error) throw error;
                const transactionId = insertedTrxs && insertedTrxs.length > 0 ? insertedTrxs[0].id : null;

                // Send Notification (Telegram)
                if (telegramBotToken.value) {
                    try {
                        let notifyMsg = '🔔 รายการใหม่ (บิลซื้อขาย)\n';
                        notifyMsg += `👤 ลูกค้า: ${trData[0].customer_name}\n`;
                        if (trData[0].phone) notifyMsg += `📞 เบอร์โทร: ${trData[0].phone}\n`;
                        notifyMsg += `----------------\n`;

                        trData.forEach((item, index) => {
                            let tName = item.type;
                            if (item.type === 'tong_lom') tName = 'ทองหลอม';
                            if (item.type === 'tong_roop') tName = 'ทองรูปพรรณ';
                            if (item.type === 'tong_tang') tName = 'ทองแท่ง';
                            if (item.type === 'silver') tName = 'เงิน';
                            if (item.type === 'silver_jewelry') tName = 'เครื่องประดับเงิน';
                            if (item.type === 'platinum') tName = 'ทองคำขาว';

                            notifyMsg += `${index + 1}. ${tName}\n`;
                            if (item.weight) notifyMsg += `⚖️ น้ำหนัก: ${item.weight} กรัม\n`;
                            if (item.percent) notifyMsg += `✨ เปอร์เซ็นต์: ${item.percent}%\n`;
                            notifyMsg += `💎 ราคาทอง(ฐาน): ${formatCurrency(item.base_price)} ฿\n`;
                            notifyMsg += `💰 ยอดสุทธิ: ${formatCurrency(item.net_price)} ฿\n`;
                            notifyMsg += `----------------\n`;
                        });

                        notifyMsg += `📌 รวมทั้งบิล: ${formatCurrency(billTotal.value)} ฿\n`;
                        if (cashAmountToPay.value > 0) notifyMsg += `💵 เงินสด: ${formatCurrency(cashAmountToPay.value)} ฿\n`;
                        if (transferAmount.value > 0) notifyMsg += `📱 โอนเงิน: ${formatCurrency(transferAmount.value)} ฿`;

                        sendAppNotification(notifyMsg);
                    } catch (err) {
                        console.error('Error sending notification:', err);
                    }
                }

                // Deduct drawer balance
                preDeductBalance = await deductDrawerBalance(cashAmountToPay.value, transactionId);

                // Update lock status if this bill was created from locks
                if (currentBillLocks.value.length > 0) {
                    try {
                        await supabase.from('gold_locks')
                            .update({
                                status: 'completed',
                                updated_at: new Date().toISOString(),
                                transaction_id: transactionId
                            })
                            .in('id', currentBillLocks.value);
                        const completedIds = [...currentBillLocks.value];
                        currentBillLocks.value = [];
                        pendingLocks.value = pendingLocks.value.filter(l => !completedIds.includes(l.id));
                        loadPendingLocks(true);
                    } catch (err) {
                        console.error('Error updating lock status:', err);
                    }
                }

                saving.value = false;
                nextTick(() => {
                    triggerPrint();
                });
            } catch (error) {
                saving.value = false;
                alert('เกิดข้อผิดพลาดในการบันทึก: ' + error.message);
            }
        };

        const viewLockBill = async (transactionId) => {
            if (!transactionId) return;
            try {
                // 1. Fetch the transaction to get created_at
                const { data: tx, error } = await supabase
                    .from('transactions')
                    .select('created_at')
                    .eq('id', transactionId)
                    .single();
                if (error || !tx) {
                    alert('ไม่พบบิลนี้ (อาจถูกลบไปแล้ว)');
                    return;
                }

                // 2. Fetch all transactions with the same created_at
                const { data: groupItems, error: groupErr } = await supabase
                    .from('transactions')
                    .select('*')
                    .eq('created_at', tx.created_at)
                    .order('created_at');
                if (groupErr) throw groupErr;

                if (groupItems && groupItems.length > 0) {
                    const firstItem = groupItems[0];
                    // Structure the group object required by reprintGroup
                    const group = {
                        items: groupItems,
                        customer_name: firstItem.customer_name,
                        phone: firstItem.phone,
                        id_card: firstItem.id_card,
                        address: firstItem.address,
                        created_at: firstItem.created_at,
                        signature: firstItem.signature
                    };
                    await reprintGroup(group, false);
                }
            } catch (err) {
                console.error("Error fetching bill for lock:", err);
                alert("เกิดข้อผิดพลาดในการโหลดบิล");
            }
        };

        // --- Thai ID Reader Integration ---
        const readIdCard = async () => {
            if (readCardLoading.value) return;
            readCardLoading.value = true;

            try {
                // Fetch from the local bridge server
                const response = await fetch('http://localhost:8080/read', {
                    method: 'GET',
                    mode: 'cors',
                    cache: 'no-cache'
                });

                if (!response.ok) throw new Error('ระบบเบื้องหลัง (Bridge) ไม่ตอบสนอง');

                const result = await response.json();
                console.log('Bridge Response:', result);

                if (result.status === 'success' && result.data) {
                    const data = result.data;
                    // Populate fields
                    calcForm.value.customerName = data.full_name || '';
                    calcForm.value.idCard = data.cid || '';
                    calcForm.value.address = data.address || '';
                    let photoBase64 = data.photo_base64 || '';
                    if (photoBase64 && !photoBase64.startsWith('data:')) {
                        photoBase64 = 'data:image/jpeg;base64,' + photoBase64;
                    }
                    calcForm.value.idCardPhoto = photoBase64;
                    calcForm.value.expireDate = data.expire_date || '';

                    // Clear previous customer-specific state before fetching
                    calcForm.value.phone = '';
                    lastSignature.value = null;
                    isOldCustomer.value = false;

                    console.log('Read ID Card Success:', data.full_name);

                    // Fetch existing customer phone and signature if available
                    if (data.cid && isLoggedIn.value) {
                        try {
                            const { data: pastTx, error } = await supabase
                                .from('transactions')
                                .select('phone, signature')
                                .eq('id_card', data.cid)
                                .order('created_at', { ascending: false })
                                .limit(10);

                            if (!error && pastTx && pastTx.length > 0) {
                                isOldCustomer.value = true;
                                const validPhoneTx = pastTx.find(tx => tx.phone && tx.phone.trim() !== '' && tx.phone !== 'null' && tx.phone !== 'undefined');
                                const validSigTx = pastTx.find(tx => tx.signature && tx.signature.trim() !== '' && tx.signature !== 'null' && tx.signature !== 'undefined');

                                if (validPhoneTx) calcForm.value.phone = validPhoneTx.phone;
                                if (validSigTx) lastSignature.value = fixUrl(validSigTx.signature);

                                if (validPhoneTx || validSigTx) console.log('Loaded previous customer data');
                            }

                            const { data: custData } = await supabase.from('customers').select('tier').eq('id_card', data.cid).single();
                            if (custData && custData.tier) {
                                calcForm.value.customerTier = custData.tier;
                            } else {
                                calcForm.value.customerTier = 'normal';
                            }
                        } catch (err) {
                            console.error('Error fetching past customer data:', err);
                        }
                    }
                } else {
                    alert('เกิดข้อผิดพลาด: ' + (result.message || 'ไม่สามารถอ่านข้อมูลได้'));
                }
            } catch (err) {
                console.error('Bridge Connection Error:', err);
                alert('ไม่สามารถเชื่อมต่อกับเครื่องอ่านบัตรได้ กรุณารันคำสั่งรันระบบเบื้องหลัง หรือตรวจสอบการเชื่อมต่อเครื่องอ่านบัตร');
            } finally {
                readCardLoading.value = false;
            }
        };

        // --- Fetch Customer by Manual Input ---
        let fetchCustomerTimeout = null;
        const showCustomerSearch = ref(false);
        const customerSearchResults = ref([]);

        const fixUrl = (url) => {
            if (!url || url === 'null' || url === 'undefined' || typeof url !== 'string') return null;
            if (url.startsWith('data:')) return url;
            try {
                const urlObj = new URL(url);
                const match = urlObj.pathname.match(/\/storage\/v1\/object\/public\/(.*)/);
                if (match && match[1]) {
                    return `${supabaseUrl}/storage/v1/object/public/${match[1]}`;
                }
                return url;
            } catch (e) {
                if (url.includes('storage/v1/object/public/')) {
                    const match = url.match(/\/storage\/v1\/object\/public\/(.*)/);
                    if (match && match[1]) return `${supabaseUrl}/storage/v1/object/public/${match[1]}`;
                }
                if (url.startsWith('transaction_assets/')) {
                    return `${supabaseUrl}/storage/v1/object/public/${url}`;
                }
                return `${supabaseUrl}/storage/v1/object/public/transaction_assets/${url}`;
            }
        };

        const fetchCustomerByField = async (field, value) => {
            if (!isLoggedIn.value || !value || value.trim().length < 3) {
                showCustomerSearch.value = false;
                return;
            }
            try {
                let query = supabase
                    .from('transactions')
                    .select('customer_name, phone, id_card, id_card_photo, signature, address')
                    .order('created_at', { ascending: false })
                    .limit(50);

                if (field === 'customer_name') {
                    query = query.ilike('customer_name', `%${value.trim()}%`);
                } else {
                    query = query.eq(field, value.trim());
                }

                const { data: pastTx, error } = await query;

                if (!error && pastTx && pastTx.length > 0) {
                    const uniqueCustomersMap = new Map();
                    pastTx.forEach(tx => {
                        if (!tx.customer_name) return;
                        const key = tx.id_card ? tx.id_card : (tx.phone ? tx.phone : tx.customer_name);
                        if (!uniqueCustomersMap.has(key)) {
                            const customerTxs = pastTx.filter(t => (t.id_card && t.id_card === key) || (t.phone && t.phone === key) || (t.customer_name === key));

                            const latestPhone = customerTxs.find(t => t.phone && t.phone.trim() !== '' && t.phone !== 'null' && t.phone !== 'undefined');
                            const latestIdCardTx = customerTxs.find(t => t.id_card && t.id_card.trim() !== '' && t.id_card !== 'null' && t.id_card !== 'undefined');
                            const latestPhotoTx = customerTxs.find(t => t.id_card_photo && t.id_card_photo.trim() !== '' && t.id_card_photo !== 'null' && t.id_card_photo !== 'undefined');
                            const latestSigTx = customerTxs.find(t => t.signature && t.signature.trim() !== '' && t.signature !== 'null' && t.signature !== 'undefined');
                            const latestAddress = customerTxs.find(t => t.address && t.address.trim() !== '' && t.address !== 'null' && t.address !== 'undefined');

                            uniqueCustomersMap.set(key, {
                                customer_name: tx.customer_name,
                                phone: latestPhone ? latestPhone.phone : '',
                                id_card: latestIdCardTx ? latestIdCardTx.id_card : '',
                                address: latestAddress ? latestAddress.address : '',
                                id_card_photo: latestPhotoTx ? latestPhotoTx.id_card_photo : '',
                                signature: latestSigTx ? latestSigTx.signature : ''
                            });
                        }
                    });

                    const uniqueCustomers = Array.from(uniqueCustomersMap.values());

                    if (uniqueCustomers.length === 1) {
                        applyCustomerData(uniqueCustomers[0], field);
                        showCustomerSearch.value = false;
                    } else if (uniqueCustomers.length > 1) {
                        customerSearchResults.value = uniqueCustomers;
                        showCustomerSearch.value = true;
                    } else {
                        showCustomerSearch.value = false;
                    }
                } else {
                    showCustomerSearch.value = false;
                }
            } catch (err) {
                console.error('Error fetching customer by ' + field + ':', err);
            }
        };

        const applyCustomerData = async (customer, field) => {
            let loadedAny = false;

            // Overwrite with full name if different
            if (customer.customer_name && calcForm.value.customerName !== customer.customer_name) {
                calcForm.value.customerName = customer.customer_name;
                loadedAny = true;
            }
            // Overwrite with full phone if different
            if (customer.phone && calcForm.value.phone !== customer.phone) {
                calcForm.value.phone = customer.phone;
                loadedAny = true;
            }
            if (customer.id_card && (!calcForm.value.idCard || calcForm.value.idCard === '')) {
                calcForm.value.idCard = customer.id_card;
                loadedAny = true;
            }
            if (customer.address && (!calcForm.value.address || calcForm.value.address === '')) {
                calcForm.value.address = customer.address;
                loadedAny = true;
            }
            if (customer.id_card_photo && (!calcForm.value.idCardPhoto || calcForm.value.idCardPhoto === '')) {
                calcForm.value.idCardPhoto = fixUrl(customer.id_card_photo);
                loadedAny = true;
            }
            if (customer.signature && !lastSignature.value) {
                lastSignature.value = fixUrl(customer.signature);
                loadedAny = true;
            }
            if (loadedAny) {
                isOldCustomer.value = true;
                console.log('Loaded customer data');
            }

            if (customer.id_card && !customer.id_card.startsWith('NO_ID_')) {
                const { data: custData } = await supabase.from('customers').select('tier').eq('id_card', customer.id_card).single();
                if (custData && custData.tier) {
                    calcForm.value.customerTier = custData.tier;
                } else {
                    calcForm.value.customerTier = 'normal';
                }
            } else if (customer.customer_name) {
                const { data } = await supabase.from('customers').select('tier').eq('customer_name', customer.customer_name.trim());
                if (data && data.length > 0) {
                    const vipTier = data.find(c => ['vip', 'vvip', 'network', 'network_vip', 'network_vvip'].includes(c.tier));
                    if (vipTier) {
                        calcForm.value.customerTier = vipTier.tier;
                    } else {
                        calcForm.value.customerTier = 'normal';
                    }
                } else {
                    calcForm.value.customerTier = 'normal';
                }
            } else {
                calcForm.value.customerTier = 'normal';
            }
        };

        const selectCustomer = async (customer) => {
            calcForm.value.customerName = customer.customer_name;
            if (customer.phone) calcForm.value.phone = customer.phone;
            if (customer.id_card) calcForm.value.idCard = customer.id_card;
            if (customer.address) calcForm.value.address = customer.address;
            if (customer.id_card_photo) calcForm.value.idCardPhoto = fixUrl(customer.id_card_photo);
            if (customer.signature) lastSignature.value = fixUrl(customer.signature);
            isOldCustomer.value = true;

            if (customer.id_card && !customer.id_card.startsWith('NO_ID_')) {
                const { data: custData } = await supabase.from('customers').select('tier').eq('id_card', customer.id_card).single();
                if (custData && custData.tier) {
                    calcForm.value.customerTier = custData.tier;
                } else {
                    calcForm.value.customerTier = 'normal';
                }
            } else if (customer.customer_name) {
                const { data } = await supabase.from('customers').select('tier').eq('customer_name', customer.customer_name.trim());
                if (data && data.length > 0) {
                    const vipTier = data.find(c => ['vip', 'vvip', 'network', 'network_vip', 'network_vvip'].includes(c.tier));
                    if (vipTier) {
                        calcForm.value.customerTier = vipTier.tier;
                    } else {
                        calcForm.value.customerTier = 'normal';
                    }
                } else {
                    calcForm.value.customerTier = 'normal';
                }
            } else {
                calcForm.value.customerTier = 'normal';
            }

            showCustomerSearch.value = false;
        };

        watch(() => calcForm.value.phone, (newVal) => {
            if (pauseCustomerWatch) return;
            clearTimeout(fetchCustomerTimeout);
            if (newVal && newVal.length >= 9) { // Trigger search when phone is almost complete
                fetchCustomerTimeout = setTimeout(() => {
                    fetchCustomerByField('phone', newVal);
                }, 600);
            }
        });

        watch(() => calcForm.value.customerName, async (newVal) => {
            if (pauseCustomerWatch) return;
            clearTimeout(fetchCustomerTimeout);

            if (newVal && newVal.trim().length >= 2 && (isAdmin.value || isEmployee.value) && currentTab.value === 'calculator') {
                loadPendingLocks();
            }

            if (newVal && newVal.trim().length >= 2) {
                const { data } = await supabase.from('customers').select('tier').eq('customer_name', newVal.trim());
                if (data && data.length > 0) {
                    const vipTier = data.find(c => ['vip', 'vvip', 'network', 'network_vip', 'network_vvip'].includes(c.tier));
                    if (vipTier) {
                        calcForm.value.customerTier = vipTier.tier;
                    } else {
                        calcForm.value.customerTier = 'normal';
                    }
                } else {
                    calcForm.value.customerTier = 'normal';
                }
            } else {
                calcForm.value.customerTier = 'normal';
            }

            if (newVal && newVal.length >= 3) {
                fetchCustomerTimeout = setTimeout(() => {
                    fetchCustomerByField('customer_name', newVal);
                }, 800);
            }
        });

        // Graph
        const initChart = () => {
            const container = document.getElementById('tradingview_gold');
            if (container && window.TradingView) {
                container.innerHTML = '';
                new window.TradingView.widget({
                    "autosize": true,
                    "symbol": "OANDA:XAUUSD",
                    "interval": "60",
                    "timezone": "Asia/Bangkok",
                    "theme": "dark",
                    "style": "1",
                    "locale": "th_TH",
                    "enable_publishing": false,
                    "backgroundColor": "rgba(24, 24, 27, 0.4)",
                    "gridColor": "rgba(255, 255, 255, 0.05)",
                    "hide_top_toolbar": false,
                    "hide_legend": false,
                    "save_image": false,
                    "container_id": "tradingview_gold"
                });
            } else if (container && !window.TradingView) {
                setTimeout(initChart, 300);
            }
        };

        const updateChart = (timeLabel, gold, silver) => {
            // TradingView widget handles real-time data internally
        };

        let isCheckingTargets = false;
        const checkAndExecuteTargets = async (currentBuyPrice) => {
            if (!isAdmin.value && !isEmployee.value) return;
            if (isCheckingTargets) return;
            currentLockClockTick.value = Date.now();
            if (!isMerchantLockOpen.value) return;

            const activeTargets = allTargets.value.filter(t => t.status === 'active');
            if (activeTargets.length === 0) return;

            isCheckingTargets = true;
            let triggeredAny = false;

            for (const target of activeTargets) {
                if (currentBuyPrice >= target.target_price) {
                    target.status = 'processing'; // prevent re-entry
                    try {
                        const { data: insertedLock, error: lockErr } = await supabase.from('gold_locks').insert([{
                            merchant_email: target.merchant_email,
                            merchant_name: target.merchant_name,
                            type: target.type,
                            locked_price: target.target_price,
                            weight_baht: target.weight_baht,
                            status: 'pending'
                        }]).select();

                        if (!lockErr) {
                            const lockId = insertedLock?.[0]?.id;

                            // ยิงบิลไปยัง JK-Gold สำหรับออโต้ล็อค
                            triggerJkGoldBill({
                                price: target.target_price,
                                weight_baht: target.weight_baht,
                                type: target.type,
                                merchant_name: target.merchant_name,
                                lock_id: lockId
                            });

                            await supabase.from('gold_targets').update({
                                status: 'triggered',
                                triggered_at: new Date().toISOString()
                            }).eq('id', target.id);

                            try {
                                sendAppNotification(`🔔 ออโต้ล็อคสำเร็จ!\nพ่อค้า: ${target.merchant_name || target.merchant_email}\nราคา: ${Number(target.target_price).toLocaleString('th-TH')}\nน้ำหนัก: ${target.weight_baht} บาท`);
                            } catch (e) { }
                            triggeredAny = true;
                        } else {
                            target.status = 'active';
                        }
                    } catch (e) {
                        console.error('Error executing auto-lock:', e);
                        target.status = 'active';
                    }
                }
            }

            if (triggeredAny) {
                loadLocks();
                loadTargets();
            }
            isCheckingTargets = false;
        };

        const fetchPrices = async () => {
            try {
                // Fetch Gold API
                const resGold = await fetch('/api/gold');
                if (resGold.ok) {
                    const dataGold = await resGold.json();
                    if (dataGold && dataGold.ok && dataGold.prices) {
                        const barBuy = parseFloat(dataGold.prices.bar.buy);
                        const barSell = parseFloat(dataGold.prices.bar.sell);
                        const ornBuy = parseFloat(dataGold.prices.orn.buy);
                        const ornSell = parseFloat(dataGold.prices.orn.sell);

                        priceTrendGold.value = barBuy - (goldPrice.value || barBuy);

                        // Use bar.buy as the base for all calculations (goldPrice)
                        goldPrice.value = barBuy; // ใช้ราคารับซื้อ (Buy) เป็นฐานการคำนวณตามสั่ง
                        goldPriceBid.value = barBuy;
                        goldPriceAsk.value = barSell;
                        goldOrnBuy.value = ornBuy;
                        goldOrnSell.value = ornSell;

                        if (dataGold.meta) {
                            goldPriceMeta.value = dataGold.meta;
                        }

                        // Run Auto-Lock engine for targets
                        checkAndExecuteTargets(barBuy);
                    }
                }

                // Fetch XAG API
                if (!useManualSilverPrice.value) {
                    const resXag = await fetch('/api/xag');
                    if (resXag.ok) {
                        const dataXag = await resXag.json();
                        if (dataXag) {
                            const sell = parseFloat(dataXag.sell);
                            const buy = parseFloat(dataXag.buy);
                            silverPriceSpot.value = parseFloat(dataXag.spot);
                            silverPriceExchange.value = parseFloat(dataXag.exchange);
                            priceTrendSilver.value = buy - (silverPrice.value || buy);

                            silverPriceSell.value = sell;
                            silverPriceBuy.value = buy;
                            silverPrice.value = buy; // Reference for calculation (รับซื้อ)
                        }
                    }
                } else {
                    silverPrice.value = manualSilverPrice.value;
                    silverPriceSell.value = manualSilverPrice.value;
                    silverPriceBuy.value = manualSilverPrice.value;
                    priceTrendSilver.value = 0;
                }

                // Update graph
                if (goldPrice.value > 0 || silverPrice.value > 0) {
                    const timeStr = new Date().toLocaleTimeString('th-TH');
                    updateChart(timeStr, goldPrice.value, silverPrice.value);
                }
            } catch (err) {
                console.error('Fetch prices failed', err);
            }
        };

        const resetAttendanceData = () => {
            attendanceData.value = { idCard: '', name: '', photo: '' };
        };

        const readCardForAttendance = async () => {
            if (attendanceLoading.value) return;
            attendanceLoading.value = true;
            try {
                const response = await fetch('http://localhost:8080/read', {
                    method: 'GET',
                    mode: 'cors',
                    cache: 'no-cache'
                });
                if (!response.ok) throw new Error('ระบบเบื้องหลัง (Bridge) ไม่ตอบสนอง');
                const result = await response.json();
                if (result.status === 'success' && result.data) {
                    attendanceData.value.name = result.data.full_name || '';
                    attendanceData.value.idCard = result.data.cid || '';
                    let photoBase64 = result.data.photo_base64 || '';
                    if (photoBase64 && !photoBase64.startsWith('data:')) {
                        photoBase64 = 'data:image/jpeg;base64,' + photoBase64;
                    }
                    attendanceData.value.photo = photoBase64;
                } else {
                    alert('เกิดข้อผิดพลาด: ' + (result.message || 'ไม่สามารถอ่านข้อมูลได้'));
                }
            } catch (err) {
                console.error('Bridge Connection Error:', err);
                alert('ไม่สามารถเชื่อมต่อกับเครื่องอ่านบัตรได้ กรุณาตรวจสอบว่าโปรแกรมอ่านบัตรทำงานอยู่หรือไม่');
            } finally {
                attendanceLoading.value = false;
            }
        };

        const deleteAttendance = async (id) => {
            if (!isAdmin.value) return;
            const confirmDelete = await showAppModal('confirm', 'ยืนยันการลบ', 'คุณต้องการลบข้อมูลการลงเวลานี้ใช่หรือไม่?', [], 'ลบข้อมูล', 'ยกเลิก');
            if (!confirmDelete) return;

            try {
                const { error } = await supabase.from('attendance').delete().eq('id', id);
                if (error) throw error;

                // Reload data
                loadTodayAttendance();
                if (isAdmin.value && currentTab.value === 'attendance') {
                    loadAttendanceSummary();
                }
            } catch (err) {
                console.error('Error deleting attendance:', err);
                alert('เกิดข้อผิดพลาดในการลบข้อมูล');
            }
        };

        const filteredAttendanceList = computed(() => {
            if (!attendanceSearchQuery.value || !attendanceSearchQuery.value.trim()) {
                return todayAttendance.value;
            }
            const q = attendanceSearchQuery.value.trim().toLowerCase();
            return todayAttendance.value.filter(log =>
                (log.name && log.name.toLowerCase().includes(q)) ||
                (log.id_card && log.id_card.toLowerCase().includes(q))
            );
        });

        const attendanceStats = computed(() => {
            const list = filteredAttendanceList.value;
            let lateCount = 0;
            let lateMins = 0;
            let otMins = 0;
            let totalDeduction = 0;

            list.forEach(item => {
                if (item.late_minutes > 0) {
                    lateCount++;
                    lateMins += Number(item.late_minutes) || 0;
                    totalDeduction += Number(item.deduction_amount) || 0;
                }
                if (item.ot_minutes > 0) {
                    otMins += Number(item.ot_minutes) || 0;
                }
            });

            return {
                totalCount: list.length,
                lateCount,
                lateMins,
                otMins,
                totalDeduction
            };
        });

        const loadTodayAttendance = async () => {
            loadingAttendanceList.value = true;
            try {
                let query = supabase
                    .from('attendance')
                    .select('*')
                    .order('date', { ascending: false })
                    .order('created_at', { ascending: false });

                const now = new Date();
                const bkkTime = new Date(now.toLocaleString("en-US", { timeZone: "Asia/Bangkok" }));
                const getBkkDateStr = (d) => {
                    const year = d.getFullYear();
                    const month = String(d.getMonth() + 1).padStart(2, '0');
                    const day = String(d.getDate()).padStart(2, '0');
                    return `${year}-${month}-${day}`;
                };

                let startStr = '';
                let endStr = '';

                if (attendanceFilterMode.value === 'today') {
                    startStr = getBkkDateStr(bkkTime);
                    endStr = startStr;
                } else if (attendanceFilterMode.value === 'yesterday') {
                    const yDate = new Date(bkkTime);
                    yDate.setDate(yDate.getDate() - 1);
                    startStr = getBkkDateStr(yDate);
                    endStr = startStr;
                } else if (attendanceFilterMode.value === 'week') {
                    const wStart = new Date(bkkTime);
                    const day = wStart.getDay();
                    const diff = wStart.getDate() - day + (day === 0 ? -6 : 1); // Monday
                    wStart.setDate(diff);
                    startStr = getBkkDateStr(wStart);
                    endStr = getBkkDateStr(bkkTime);
                } else if (attendanceFilterMode.value === 'month') {
                    const mStart = new Date(bkkTime.getFullYear(), bkkTime.getMonth(), 1);
                    const mEnd = new Date(bkkTime.getFullYear(), bkkTime.getMonth() + 1, 0);
                    startStr = getBkkDateStr(mStart);
                    endStr = getBkkDateStr(mEnd);
                } else if (attendanceFilterMode.value === 'range') {
                    startStr = attendanceStartDate.value;
                    endStr = attendanceEndDate.value;
                }

                if (attendanceFilterMode.value !== 'all') {
                    if (startStr && endStr) {
                        query = query.gte('date', startStr).lte('date', endStr);
                    } else if (startStr) {
                        query = query.gte('date', startStr);
                    } else if (endStr) {
                        query = query.lte('date', endStr);
                    }
                } else {
                    query = query.limit(300);
                }

                const { data, error } = await query;
                if (error) throw error;
                todayAttendance.value = data || [];
            } catch (err) {
                console.error('Error loading attendance', err);
            } finally {
                loadingAttendanceList.value = false;
            }
        };

        const submitCheckIn = async () => {
            if (submittingAttendance.value || !attendanceData.value.idCard) return;
            submittingAttendance.value = true;
            try {
                const now = new Date();
                const bkkTime = new Date(now.toLocaleString("en-US", { timeZone: "Asia/Bangkok" }));
                const checkInTimeStr = String(bkkTime.getHours()).padStart(2, '0') + ':' + String(bkkTime.getMinutes()).padStart(2, '0') + ':' + String(bkkTime.getSeconds()).padStart(2, '0');
                const todayStr = bkkTime.getFullYear() + '-' + String(bkkTime.getMonth() + 1).padStart(2, '0') + '-' + String(bkkTime.getDate()).padStart(2, '0');

                // Calculate late minutes based on 08:40
                let lateMinutes = 0;
                const currentMins = bkkTime.getHours() * 60 + bkkTime.getMinutes();
                const targetMins = 8 * 60 + 40; // 08:40
                if (currentMins > targetMins) {
                    lateMinutes = currentMins - targetMins;
                }

                const deduction = lateMinutes * lateDeductionRate.value;
                const empName = attendanceData.value.name || 'ไม่ระบุชื่อ';
                const idCard = attendanceData.value.idCard || '-';

                const { error } = await supabase.from('attendance').insert([{
                    id_card: idCard,
                    name: empName,
                    date: todayStr,
                    check_in_time: checkInTimeStr,
                    late_minutes: lateMinutes,
                    deduction_amount: deduction
                }]);

                if (error) throw error;

                // ส่งการแจ้งเตือน
                try {
                    let notifyMsg = `⏰ แจ้งเตือน: ลงเวลาเข้างาน\n`;
                    notifyMsg += `👤 พนักงาน: ${empName}\n`;
                    notifyMsg += `🆔 รหัสบัตร: ${idCard}\n`;
                    notifyMsg += `📅 วันที่: ${todayStr}\n`;
                    notifyMsg += `🕒 เวลาเข้างาน: ${checkInTimeStr} น.\n`;
                    if (lateMinutes > 0) {
                        notifyMsg += `⚠️ สถานะ: มาสาย ${lateMinutes} นาที (หัก ${deduction} บาท)`;
                    } else {
                        notifyMsg += `✅ สถานะ: ตรงเวลา`;
                    }
                    sendAppNotification(notifyMsg);
                } catch (notifyErr) {
                    console.error('Error sending check-in notify:', notifyErr);
                }

                let alertMessage = 'บันทึกเวลาเข้างานเรียบร้อยแล้ว\nเวลาเข้างานของคุณคือ: ' + checkInTimeStr;
                if (lateMinutes > 0) {
                    alertMessage += `\n\n⚠️ คุณมาสาย ${lateMinutes} นาที\nยอดหัก: ${deduction} บาท`;
                } else {
                    alertMessage += '\n\n✅ วันนี้คุณมาตรงเวลาเยี่ยมมากครับ!';
                }

                await showAppModal('alert', 'สำเร็จ', alertMessage);
                resetAttendanceData();
                loadTodayAttendance();
            } catch (err) {
                console.error('Error submitting attendance', err);
                alert('เกิดข้อผิดพลาดในการบันทึกเวลา');
            } finally {
                submittingAttendance.value = false;
            }
        };

        const submitCheckOut = async () => {
            if (submittingAttendance.value || !attendanceData.value.idCard) return;
            submittingAttendance.value = true;
            try {
                const now = new Date();
                const bkkTime = new Date(now.toLocaleString("en-US", { timeZone: "Asia/Bangkok" }));
                const checkOutTimeStr = String(bkkTime.getHours()).padStart(2, '0') + ':' + String(bkkTime.getMinutes()).padStart(2, '0') + ':' + String(bkkTime.getSeconds()).padStart(2, '0');
                const todayStr = bkkTime.getFullYear() + '-' + String(bkkTime.getMonth() + 1).padStart(2, '0') + '-' + String(bkkTime.getDate()).padStart(2, '0');

                // Check if checked in today
                const { data: existingData, error: findError } = await supabase
                    .from('attendance')
                    .select('*')
                    .eq('id_card', attendanceData.value.idCard)
                    .eq('date', todayStr)
                    .order('created_at', { ascending: false })
                    .limit(1)
                    .single();

                if (findError || !existingData) {
                    alert('ไม่พบข้อมูลการเข้างานของวันนี้ กรุณาบันทึกเวลาเข้างานก่อน');
                    return;
                }

                // Calculate OT: เมื่อออกงานตั้งแต่ 18:00 น. เป็นต้นไป ให้นับ OT ตั้งแต่เวลา 17:30 น.
                let otMinutes = 0;
                const currentMins = bkkTime.getHours() * 60 + bkkTime.getMinutes();
                const otThresholdMins = 18 * 60; // 18:00
                const otStartMins = 17 * 60 + 30; // 17:30

                if (currentMins >= otThresholdMins) {
                    otMinutes = currentMins - otStartMins;
                }

                const { error: updateError } = await supabase
                    .from('attendance')
                    .update({
                        check_out_time: checkOutTimeStr,
                        ot_minutes: otMinutes
                    })
                    .eq('id', existingData.id);

                if (updateError) throw updateError;

                // ส่งการแจ้งเตือน
                try {
                    const empName = attendanceData.value.name || existingData.name || 'ไม่ระบุชื่อ';
                    const idCard = attendanceData.value.idCard || existingData.id_card || '-';
                    let notifyMsg = `🚪 แจ้งเตือน: ลงเวลาออกงาน\n`;
                    notifyMsg += `👤 พนักงาน: ${empName}\n`;
                    notifyMsg += `🆔 รหัสบัตร: ${idCard}\n`;
                    notifyMsg += `📅 วันที่: ${todayStr}\n`;
                    notifyMsg += `🕒 เวลาออกงาน: ${checkOutTimeStr} น.\n`;
                    if (existingData.check_in_time) {
                        notifyMsg += `⏰ เวลาเข้างาน: ${existingData.check_in_time} น.\n`;
                    }
                    if (otMinutes > 0) {
                        notifyMsg += `🕒 OT: ${otMinutes} นาที`;
                    } else {
                        notifyMsg += `✅ สถานะ: ออกงานปกติ`;
                    }
                    sendAppNotification(notifyMsg);
                } catch (notifyErr) {
                    console.error('Error sending check-out notify:', notifyErr);
                }

                let alertMessage = 'บันทึกเวลาออกงานเรียบร้อยแล้ว\nเวลาออกงานของคุณคือ: ' + checkOutTimeStr;
                if (otMinutes > 0 && isAdmin.value) {
                    alertMessage += `\n\n🕒 ทำ OT ไปทั้งหมด ${otMinutes} นาที`;
                }

                await showAppModal('alert', 'สำเร็จ', alertMessage);
                resetAttendanceData();
                loadTodayAttendance();
            } catch (err) {
                console.error('Error submitting checkout', err);
                alert('เกิดข้อผิดพลาดในการบันทึกเวลาออกงาน');
            } finally {
                submittingAttendance.value = false;
            }
        };

        const loadAttendanceSummary = async () => {
            if (!isAdmin.value) return;
            loadingAttendanceSummary.value = true;
            try {
                const startDate = `${attendanceSummaryMonth.value}-01`;
                const dateParts = attendanceSummaryMonth.value.split('-');
                const endDateObj = new Date(dateParts[0], dateParts[1], 0);
                const endDate = `${attendanceSummaryMonth.value}-${String(endDateObj.getDate()).padStart(2, '0')}`;

                const { data, error } = await supabase
                    .from('attendance')
                    .select('*')
                    .gte('date', startDate)
                    .lte('date', endDate);

                if (error) throw error;

                const summaryMap = {};
                (data || []).forEach(log => {
                    if (!summaryMap[log.id_card]) {
                        summaryMap[log.id_card] = {
                            id_card: log.id_card,
                            name: log.name,
                            total_late_minutes: 0,
                            total_ot_minutes: 0,
                            total_deduction: 0,
                            late_days: 0,
                            total_days: 0
                        };
                    }
                    summaryMap[log.id_card].total_days += 1;
                    if (log.late_minutes > 0) {
                        summaryMap[log.id_card].total_late_minutes += log.late_minutes;
                        summaryMap[log.id_card].total_deduction += Number(log.deduction_amount) || 0;
                        summaryMap[log.id_card].late_days += 1;
                    }
                    if (log.ot_minutes > 0) {
                        summaryMap[log.id_card].total_ot_minutes += log.ot_minutes;
                    }
                });

                attendanceSummary.value = Object.values(summaryMap).sort((a, b) => b.total_deduction - a.total_deduction);
            } catch (e) {
                console.error("Error loading attendance summary:", e);
            } finally {
                loadingAttendanceSummary.value = false;
            }
        };

        watch(attendanceSummaryMonth, () => {
            if (currentTab.value === 'attendance' && isAdmin.value) {
                loadAttendanceSummary();
            }
        });

        watch(attendanceFilterMode, (newVal) => {
            if (newVal !== 'range') {
                loadTodayAttendance();
            }
        });

        watch(expenseFilterMode, () => {
            fetchExpenseRequests();
        });

        watch(currentTab, (newTab) => {
            if (newTab === 'attendance') {
                loadTodayAttendance();
                if (isAdmin.value) loadAttendanceSummary();
                // Update time display every second when on attendance tab
                const timeInterval = setInterval(() => {
                    const el = document.getElementById('attendanceCurrentTime');
                    if (el) {
                        el.innerText = new Date().toLocaleTimeString('th-TH');
                    }
                    if (currentTab.value !== 'attendance') {
                        clearInterval(timeInterval);
                    }
                }, 1000);
            }
        });

        const syncHashToTab = () => {
            const hash = window.location.hash.replace('#', '');
            const validTabs = ['home', 'history', 'settings', 'delivery', 'calculator', 'drawer', 'attendance', 'pre_melt', 'price_locks', 'realtime_price'];
            if (validTabs.includes(hash)) {
                currentTab.value = hash;
            } else if (!window.location.hash) {
                currentTab.value = 'home';
            }
        };

        onMounted(async () => {
            syncHashToTab();
            window.addEventListener('hashchange', syncHashToTab);

            // Prevent mouse wheel from changing focused number input values
            document.addEventListener('wheel', (e) => {
                if (document.activeElement && document.activeElement.type === 'number') {
                    e.preventDefault();
                }
            }, { passive: false });

            loadPremiums();
            loadDrawerBalance();
            await checkAuth();
            fetchExpenseRequests();

            if (currentTab.value === 'delivery' && !user.value) {
                loadDeliveryData();
            }

            nextTick(() => {
                setTimeout(() => {
                    initChart();
                    if (isLoggedIn.value && currentTab.value === 'calculator') initSignaturePad();
                }, 500); // 500ms delay for Chrome CSS transition

                fetchPrices();
                setInterval(fetchPrices, 5000); // 5 sec interval
                setInterval(() => {
                    currentLockClockTick.value = Date.now();
                }, 15000); // Update lock operating hours status every 15 sec
            });
        });

        watch([isLoggedIn, currentTab], () => {
            if (isLoggedIn.value && currentTab.value === 'calculator') {
                nextTick(() => {
                    setTimeout(initSignaturePad, 300);
                });
            }
        });

        watch(currentTab, (newTab, oldTab) => {
            if (newTab !== oldTab) {
                if (document.activeElement && typeof document.activeElement.blur === 'function') {
                    document.activeElement.blur();
                }
                window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
                document.documentElement.scrollTop = 0;
                document.body.scrollTop = 0;

                nextTick(() => {
                    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
                    document.documentElement.scrollTop = 0;
                    document.body.scrollTop = 0;
                });

                setTimeout(() => {
                    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
                    document.documentElement.scrollTop = 0;
                    document.body.scrollTop = 0;
                }, 350);
            }

            if (window.location.hash.replace('#', '') !== newTab) {
                window.location.hash = newTab;
            }
            if (newTab === 'home') {
                setTimeout(() => {
                    initChart();
                    const timeStr = new Date().toLocaleTimeString('th-TH');
                    updateChart(timeStr, goldPrice.value, silverPrice.value);
                }, 400); // 400ms delay passing CSS fade transition
            } else if (newTab === 'history') {
                loadTransactions();
            } else if (newTab === 'drawer') {
                loadDrawerBalance();
            } else if (newTab === 'delivery') {
                loadDeliveryData(true);
            }
            mobileMenuOpen.value = false;
        });

        const openCamera = () => {
            showCameraModal.value = true;
            nextTick(async () => {
                try {
                    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
                        throw new Error('เบราว์เซอร์ไม่รองรับการเข้าถึงกล้อง หรือไม่ได้ใช้งานผ่าน HTTPS/localhost');
                    }
                    const constraints = {
                        video: {
                            facingMode: 'environment',
                            width: { ideal: 1280 },
                            height: { ideal: 720 }
                        }
                    };
                    cameraStream = await navigator.mediaDevices.getUserMedia(constraints);
                    const video = document.getElementById('webcam-preview');
                    if (video) {
                        video.srcObject = cameraStream;
                    }
                } catch (err) {
                    console.error('Error accessing camera:', err);
                    alert('ไม่สามารถเปิดกล้องได้: ' + err.message);
                    showCameraModal.value = false;
                }
            });
        };

        const closeCamera = () => {
            if (cameraStream) {
                cameraStream.getTracks().forEach(track => track.stop());
            }
            showCameraModal.value = false;
        };

        const takeSnapshot = () => {
            const video = document.getElementById('webcam-preview');
            const canvas = document.getElementById('camera-canvas');
            if (video && canvas) {
                const ctx = canvas.getContext('2d');
                canvas.width = video.videoWidth;
                canvas.height = video.videoHeight;
                ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

                // Compress and set as product photo
                productPhoto.value = canvas.toDataURL('image/jpeg', 0.8);

                closeCamera();
            }
        };

        // --- New Delivery Rounds & Profit Feature ---
        const unsentTransactions = ref([]);
        const groupedUnsent = ref({
            'tong_tang': { label: 'ทองคำแท่ง', items: [], selectedIds: [] },
            'tong_roop': { label: 'ทองรูปพรรณ/ไถ่ถอน', items: [], selectedIds: [] },
            'gold_99': { label: 'ทอง (99-100%)', items: [], selectedIds: [] },
            'gold_1_98': { label: 'ทอง (1-98%)', items: [], selectedIds: [] },
            'silver_99': { label: 'เงิน (99-100%)', items: [], selectedIds: [] },
            'silver_1_98': { label: 'เงิน (1-98%)', items: [], selectedIds: [] }
        });

        const pendingIngots = ref([]);
        const meltingIngots = computed(() => pendingIngots.value.filter(ing => ing.status === 'melting'));
        const completedIngots = computed(() => pendingIngots.value.filter(ing => !ing.status || ing.status === 'completed'));
        
        const selectedCompletedIngotIds = ref([]);
        const selectedCompletedIngotsStats = computed(() => {
            const selected = completedIngots.value.filter(ing => selectedCompletedIngotIds.value.includes(ing.id));
            if (selected.length === 0) return null;
            
            let totalWeight = 0;
            let totalCost = 0;
            let totalWBP = 0;
            let totalWP = 0;
            let rawWeight = 0;

            selected.forEach(ing => {
                const ingotCost = ing.total_cost != null ? Number(ing.total_cost) : (ing.cost != null ? Number(ing.cost) : (ing.transactions ? ing.transactions.reduce((sum, t) => sum + Number(t.net_price), 0) : 0));
                totalCost += ingotCost;
                if (ing.transactions) {
                    ing.transactions.forEach(t => {
                        const w = Number(t.weight) || 0;
                        const p = Number(t.percent) || 0;
                        const bp = Number(t.base_price) || 0;
                        rawWeight += w;
                        totalWP += (w * p);
                        totalWBP += (w * bp);
                    });
                }
                totalWeight += Number(ing.melted_weight) || 0;
            });

            return {
                count: selected.length,
                totalWeight: totalWeight,
                rawWeight: rawWeight,
                avgPercent: rawWeight > 0 ? (totalWP / rawWeight) : 0,
                avgBasePrice: rawWeight > 0 ? (totalWBP / rawWeight) : 0,
                totalCost: totalCost
            };
        });

        const toggleSelectAllCompletedIngots = () => {
            if (selectedCompletedIngotIds.value.length === completedIngots.value.length) {
                selectedCompletedIngotIds.value = [];
            } else {
                selectedCompletedIngotIds.value = completedIngots.value.map(ing => ing.id);
            }
        };

        // --- Silver Storage State & Computed ---
        const ingotViewTab = ref('delivery'); // 'delivery' | 'storage'
        const storedSilverIngots = computed(() => pendingIngots.value.filter(ing => ing.status === 'stored'));
        const selectedStoredIngotIds = ref([]);

        const totalStoredSilverWeight = computed(() => {
            return storedSilverIngots.value.reduce((sum, ing) => sum + (Number(ing.melted_weight) || 0), 0);
        });

        const totalStoredSilverCost = computed(() => {
            return storedSilverIngots.value.reduce((sum, ing) => sum + (Number(ing.total_cost != null ? ing.total_cost : (ing.cost || 0))), 0);
        });

        const avgStoredSilverPercent = computed(() => {
            const list = storedSilverIngots.value;
            if (list.length === 0) return 0;
            let sumWP = 0;
            let sumW = 0;
            list.forEach(ing => {
                const w = Number(ing.melted_weight) || 0;
                const p = Number(ing.melted_percent) || 0;
                sumW += w;
                sumWP += (w * p);
            });
            return sumW > 0 ? (sumWP / sumW) : 0;
        });

        const avgStoredSilverBasePrice = computed(() => {
            const list = storedSilverIngots.value;
            if (list.length === 0) return 0;
            let sumWBP = 0;
            let sumW = 0;
            list.forEach(ing => {
                if (ing.transactions) {
                    ing.transactions.forEach(t => {
                        const w = Number(t.weight) || 0;
                        const bp = Number(t.base_price) || 0;
                        sumW += w;
                        sumWBP += (w * bp);
                    });
                }
            });
            return sumW > 0 ? (sumWBP / sumW) : 0;
        });

        const selectedStoredIngotsStats = computed(() => {
            const selected = storedSilverIngots.value.filter(ing => selectedStoredIngotIds.value.includes(ing.id));
            if (selected.length === 0) return null;
            
            let totalWeight = 0;
            let totalCost = 0;
            let totalWBP = 0;
            let totalWP = 0;
            let rawWeight = 0;

            selected.forEach(ing => {
                const ingotCost = ing.total_cost != null ? Number(ing.total_cost) : (ing.cost != null ? Number(ing.cost) : (ing.transactions ? ing.transactions.reduce((sum, t) => sum + Number(t.net_price), 0) : 0));
                totalCost += ingotCost;
                if (ing.transactions) {
                    ing.transactions.forEach(t => {
                        const w = Number(t.weight) || 0;
                        const p = Number(t.percent) || 0;
                        const bp = Number(t.base_price) || 0;
                        rawWeight += w;
                        totalWP += (w * p);
                        totalWBP += (w * bp);
                    });
                }
                totalWeight += Number(ing.melted_weight) || 0;
            });

            return {
                count: selected.length,
                totalWeight: totalWeight,
                rawWeight: rawWeight,
                avgPercent: rawWeight > 0 ? (totalWP / rawWeight) : 0,
                avgBasePrice: rawWeight > 0 ? (totalWBP / rawWeight) : 0,
                totalCost: totalCost
            };
        });

        const toggleSelectAllStoredIngots = () => {
            if (selectedStoredIngotIds.value.length === storedSilverIngots.value.length) {
                selectedStoredIngotIds.value = [];
            } else {
                selectedStoredIngotIds.value = storedSilverIngots.value.map(ing => ing.id);
            }
        };

        // --- Delivery Undo Stack & Toast State ---
        const deliveryUndoStack = ref([]);
        const activeUndoToast = ref(null);
        const showUndoHistoryMenu = ref(false);
        let undoToastTimeout = null;

        const pushDeliveryUndo = (action) => {
            const undoItem = {
                id: Date.now() + '-' + Math.random().toString(36).substring(2, 7),
                type: action.type,
                title: action.title,
                undo: action.undo,
                timestamp: new Date()
            };
            deliveryUndoStack.value.push(undoItem);
            if (deliveryUndoStack.value.length > 20) {
                deliveryUndoStack.value.shift();
            }
            showUndoToast(undoItem);
        };

        const showUndoToast = (action) => {
            if (undoToastTimeout) clearTimeout(undoToastTimeout);
            activeUndoToast.value = action;
            undoToastTimeout = setTimeout(() => {
                if (activeUndoToast.value && activeUndoToast.value.id === action.id) {
                    activeUndoToast.value = null;
                }
            }, 12000);
        };

        const dismissUndoToast = () => {
            if (undoToastTimeout) clearTimeout(undoToastTimeout);
            activeUndoToast.value = null;
        };

        const deliveryRefreshToast = ref(false);
        let deliveryRefreshToastTimeout = null;

        const manualRefreshDeliveryData = async () => {
            await loadDeliveryData(false);
            if (deliveryRefreshToastTimeout) clearTimeout(deliveryRefreshToastTimeout);
            deliveryRefreshToast.value = true;
            deliveryRefreshToastTimeout = setTimeout(() => {
                deliveryRefreshToast.value = false;
            }, 3000);
        };

        const handleTabClick = (tab) => {
            if (currentTab.value === tab) {
                if (tab === 'delivery') {
                    manualRefreshDeliveryData();
                } else if (tab === 'history') {
                    loadTransactions();
                } else if (tab === 'drawer') {
                    loadDrawerBalance();
                }
            } else {
                currentTab.value = tab;
            }
        };

        const executeDeliveryUndo = async (actionToUndo = null) => {
            let action = actionToUndo;
            if (!action) {
                if (deliveryUndoStack.value.length === 0) return;
                action = deliveryUndoStack.value.pop();
            } else {
                const idx = deliveryUndoStack.value.findIndex(a => a.id === action.id);
                if (idx !== -1) deliveryUndoStack.value.splice(idx, 1);
            }
            if (!action) return;

            if (activeUndoToast.value && activeUndoToast.value.id === action.id) {
                dismissUndoToast();
            }

            loadingDeliveryData.value = true;
            try {
                await action.undo();
                await loadDeliveryData();
                await showAppModal('alert', 'ย้อนกลับสำเร็จ', `ย้อนกลับการกระทำ "${action.title}" เรียบร้อยแล้ว`);
            } catch (err) {
                console.error("Undo error:", err);
                await showAppModal('alert', 'เกิดข้อผิดพลาดในการย้อนกลับ', err.message);
            } finally {
                loadingDeliveryData.value = false;
            }
        };

        const deliveryRoundsHistory = ref([]);
        const historyViewTab = ref('normal');

        const selectedHistoryIngotIds = ref([]);
        const selectedHistoryIngotsStats = computed(() => {
            if (selectedHistoryIngotIds.value.length === 0) return null;
            
            const allHistoryIngots = [];
            deliveryRoundsHistory.value.forEach(round => {
                if (round.delivery_ingots) {
                    allHistoryIngots.push(...round.delivery_ingots);
                }
            });
            
            const selected = allHistoryIngots.filter(ing => selectedHistoryIngotIds.value.includes(ing.id));
            if (selected.length === 0) return null;
            
            let totalWeight = 0;
            let totalCost = 0;
            let totalWBP = 0;
            let totalWP = 0;
            let rawWeight = 0;

            selected.forEach(ing => {
                const ingotCost = ing.total_cost != null ? Number(ing.total_cost) : (ing.cost != null ? Number(ing.cost) : (ing.transactions ? ing.transactions.reduce((sum, t) => sum + Number(t.net_price), 0) : 0));
                totalCost += ingotCost;
                
                if (ing.transactions) {
                    ing.transactions.forEach(t => {
                        const w = Number(t.weight) || 0;
                        const p = Number(t.percent) || 0;
                        const bp = Number(t.base_price) || 0;
                        rawWeight += w;
                        totalWP += (w * p);
                        totalWBP += (w * bp);
                    });
                } else if (ing.raw_weight) {
                    const rw = Number(ing.raw_weight) || 0;
                    const ap = Number(ing.avg_percent) || 0;
                    const abp = Number(ing.avg_base_price) || 0;
                    rawWeight += rw;
                    totalWP += (rw * ap);
                    totalWBP += (rw * abp);
                }
                
                totalWeight += Number(ing.melted_weight) || 0;
            });

            return {
                count: selected.length,
                totalWeight: totalWeight,
                rawWeight: rawWeight,
                avgPercent: rawWeight > 0 ? (totalWP / rawWeight) : 0,
                avgBasePrice: rawWeight > 0 ? (totalWBP / rawWeight) : 0,
                totalCost: totalCost
            };
        });

        const normalDeliveryRounds = computed(() => {
            return deliveryRoundsHistory.value.filter(r => {
                const ingots = Array.isArray(r.delivery_ingots) ? r.delivery_ingots : [];
                if (ingots.length === 0) return true;
                return !ingots.every(ing => ing.category && String(ing.category).startsWith('อื่นๆ:'));
            });
        });

        const otherDeliveryRounds = computed(() => {
            return deliveryRoundsHistory.value.filter(r => {
                const ingots = Array.isArray(r.delivery_ingots) ? r.delivery_ingots : [];
                return ingots.length > 0 && ingots.every(ing => ing.category && String(ing.category).startsWith('อื่นๆ:'));
            });
        });
        const loadingDeliveryData = ref(false);
        const stockDateFilterMode = ref('all');
        const stockStartDate = ref(getISODate());
        const stockEndDate = ref(getISODate());

        const historyDateFilterMode = ref('all');
        const historyStartDate = ref(getISODate());
        const historyEndDate = ref(getISODate());
        const historyStatusFilter = ref('all');

        const selectedTransactionIds = ref([]);

        const extraProfits = ref([]);
        const newExtraProfit = ref({
            profit_date: getISODate(),
            amount: '',
            note: ''
        });

        const extraProfitDateFilterMode = ref('all');
        const extraProfitStartDate = ref(getISODate());
        const extraProfitEndDate = ref(getISODate());

        const extraProfitSumForHistoryPeriod = ref(0);

        const isSilverIngot = (ing) => {
            if (!ing) return false;
            if (ing.category === 'silver') return true;
            if (typeof ing.category === 'string' && (ing.category.includes('เงิน') || ing.category.toLowerCase().includes('silver'))) return true;
            if (ing.transactions && ing.transactions.length > 0 && ing.transactions.every(t => t.type === 'silver')) return true;
            return false;
        };

        const isGoldIngot = (ing) => {
            if (!ing) return false;
            return !isSilverIngot(ing);
        };

        const loadDeliveryData = async (shouldScrollTop = false) => {
            loadingDeliveryData.value = true;
            try {
                let query = supabase.from('transactions')
                    .select('*')
                    .is('ingot_id', null);

                if (stockDateFilterMode.value === 'showcase') {
                    query = query.eq('in_showcase', true);
                } else {
                    query = query.eq('in_showcase', false);
                    if (stockDateFilterMode.value === 'range') {
                        const startOfDay = new Date(stockStartDate.value + 'T00:00:00+07:00');
                        const endOfDay = new Date(stockEndDate.value + 'T23:59:59+07:00');
                        query = query.gte('created_at', startOfDay.toISOString()).lte('created_at', endOfDay.toISOString());
                    }
                }

                query = query.order('created_at', { ascending: false });

                const { data: unsent, error: unsentErr } = await query;
                if (unsentErr) console.error("Error loading unsent transactions:", unsentErr);
                unsentTransactions.value = unsent || [];

                selectedTransactionIds.value = [];

                // Reset groups
                const groups = {
                    'tong_tang': { label: 'ทองคำแท่ง', items: [] },
                    'tong_roop': { label: 'ทองรูปพรรณ/ไถ่ถอน', items: [] },
                    'gold_99': { label: 'ทอง (99-100%)', items: [] },
                    'gold_1_98': { label: 'ทอง (1-98%)', items: [] },
                    'silver_99': { label: 'เงิน (99-100%)', items: [] },
                    'silver_1_98': { label: 'เงิน (1-98%)', items: [] }
                };

                unsentTransactions.value.forEach(t => {
                    let key = '';
                    const p = parseFloat(t.percent || 0);
                    if (t.type === 'silver') {
                        if (p >= 99) key = 'silver_99';
                        else key = 'silver_1_98';
                    } else if (t.type === 'tong_tang') {
                        key = 'tong_tang';
                    } else if (t.type === 'tong_roop' || t.type === 'redeem') {
                        key = 'tong_roop';
                    } else {
                        if (p >= 99) key = 'gold_99';
                        else key = 'gold_1_98';
                    }
                    if (key) {
                        groups[key].items.push(t);
                    }
                });
                groupedUnsent.value = groups;

                // 2. Fetch pending ingots
                const { data: pending, error: pendingErr } = await supabase
                    .from('delivery_ingots')
                    .select('*, transactions(id, type, net_price, weight, percent, base_price, details, customer_name)')
                    .is('round_id', null)
                    .order('created_at', { ascending: true });
                if (pendingErr) console.error("Error loading pending ingots:", pendingErr);
                const activePending = pending ? pending.filter(ing => ing.status !== 'melted_to_stock') : [];
                if (activePending) {
                    activePending.forEach(ing => {
                        const txs = Array.isArray(ing.transactions) ? ing.transactions : [];
                        const cost = txs.reduce((sum, t) => sum + Number(t.net_price || 0), 0);
                        ing.total_cost = cost;
                        ing.cost = cost;
                        ing.raw_weight = txs.reduce((sum, t) => sum + Number(t.weight || 0), 0);
                        let sumW = 0, sumWP = 0, sumWBP = 0;
                        txs.forEach(t => {
                            const w = Number(t.weight) || 0;
                            const p = Number(t.percent) || 0;
                            const bp = Number(t.base_price) || 0;
                            sumW += w;
                            sumWP += (w * p);
                            sumWBP += (w * bp);
                        });
                        ing.avg_percent = sumW > 0 ? (sumWP / sumW) : 0;
                        ing.avg_base_price = sumW > 0 ? (sumWBP / sumW) : 0;
                    });
                    activePending.sort((a, b) => {
                        const isASilver = isSilverIngot(a);
                        const isBSilver = isSilverIngot(b);
                        if (isASilver && !isBSilver) return 1;
                        if (!isASilver && isBSilver) return -1;
                        return 0;
                    });
                }
                pendingIngots.value = activePending || [];

                // 3. Fetch rounds history (Admin ONLY)
                if (isAdmin.value) {
                    let roundsQuery = supabase.from('delivery_rounds').select('*, delivery_ingots(*, transactions(net_price, weight, percent, base_price))').order('created_at', { ascending: false });

                    if (historyStatusFilter.value === 'completed') {
                        roundsQuery = roundsQuery.eq('status', 'completed');
                    } else if (historyStatusFilter.value === 'pending' || historyStatusFilter.value === 'waiting_transfer' || historyStatusFilter.value === 'no_payment') {
                        roundsQuery = roundsQuery.in('status', ['pending', 'gold_completed', 'silver_completed']);
                    }

                    let epQuery = supabase.from('extra_profits').select('amount');

                    if (historyDateFilterMode.value !== 'all' && historyDateFilterMode.value !== 'latest_10' && historyDateFilterMode.value !== 'latest_30') {
                        let start = new Date();
                        let end = new Date();
                        start.setHours(0, 0, 0, 0);
                        end.setHours(23, 59, 59, 999);

                        if (historyDateFilterMode.value === 'yesterday') {
                            start.setDate(start.getDate() - 1);
                            end.setDate(end.getDate() - 1);
                        } else if (historyDateFilterMode.value === 'week') {
                            const day = start.getDay();
                            const diff = start.getDate() - day + (day === 0 ? -6 : 1); // Monday
                            start.setDate(diff);
                        } else if (historyDateFilterMode.value === 'month') {
                            start.setDate(1);
                        } else if (historyDateFilterMode.value === 'year') {
                            start.setMonth(0, 1);
                        } else if (historyDateFilterMode.value === 'range') {
                            start = new Date(historyStartDate.value + 'T00:00:00+07:00');
                            end = new Date(historyEndDate.value + 'T23:59:59+07:00');
                        }

                        roundsQuery = roundsQuery.gte('created_at', start.toISOString()).lte('created_at', end.toISOString());

                        const startStr = getISODate(start);
                        const endStr = getISODate(end);
                        epQuery = epQuery.gte('profit_date', startStr).lte('profit_date', endStr);
                    } else {
                        let limitCount = 5;
                        if (historyDateFilterMode.value === 'latest_10') limitCount = 10;
                        else if (historyDateFilterMode.value === 'latest_30') limitCount = 30;
                        roundsQuery = roundsQuery.limit(limitCount);
                        epQuery = epQuery.limit(1000);
                    }

                    const [roundsRes, epRes] = await Promise.all([roundsQuery, epQuery]);

                    let rounds = roundsRes ? roundsRes.data : null;
                    if (rounds) {
                        if (historyStatusFilter.value === 'waiting_transfer') {
                            rounds = rounds.filter(r => r.status !== 'completed' && (Number(r.gold_payment || 0) > 0 || Number(r.silver_payment || 0) > 0));
                        } else if (historyStatusFilter.value === 'no_payment') {
                            rounds = rounds.filter(r => r.status === 'pending' && Number(r.gold_payment || 0) === 0 && Number(r.silver_payment || 0) === 0);
                        }
                        rounds.forEach(r => {
                            let totalCost = 0;
                            let goldCost = 0;
                            let silverCost = 0;
                            let goldWeightGrams = 0; // melted weight
                            let silverWeightGrams = 0; // melted weight
                            let goldBaseSum = 0;
                            let silverBaseSum = 0;
                            let goldRawWeightSum = 0;
                            let silverRawWeightSum = 0;
                            const ingots = Array.isArray(r.delivery_ingots) ? r.delivery_ingots : [];
                            ingots.forEach(ing => {
                                const isSilver = isSilverIngot(ing);
                                const txs = Array.isArray(ing.transactions) ? ing.transactions : [];
                                const cost = txs.reduce((sum, t) => sum + Number(t.net_price || 0), 0);
                                ing.cost = cost;
                                ing.total_cost = cost;
                                ing.raw_weight = txs.reduce((sum, t) => sum + Number(t.weight || 0), 0);
                                let sumW = 0, sumWP = 0;
                                let ingBaseSum = 0;
                                let ingRawWeightSum = 0;
                                txs.forEach(t => {
                                    const w = Number(t.weight) || 0;
                                    const p = Number(t.percent) || 0;
                                    const bp = Number(t.base_price) || 0;
                                    sumW += w;
                                    sumWP += (w * p);
                                    ingBaseSum += (bp * w);
                                    ingRawWeightSum += w;
                                    if (isSilver) {
                                        silverBaseSum += (bp * w);
                                        silverRawWeightSum += w;
                                    } else {
                                        goldBaseSum += (bp * w);
                                        goldRawWeightSum += w;
                                    }
                                });
                                ing.avg_percent = sumW > 0 ? (sumWP / sumW) : 0;
                                ing.avg_base_price = ingRawWeightSum > 0 ? (ingBaseSum / ingRawWeightSum) : 0;
                                totalCost += cost;
                                if (isSilver) {
                                    silverCost += cost;
                                    silverWeightGrams += Number(ing.melted_weight) || 0;
                                } else {
                                    goldCost += cost;
                                    goldWeightGrams += Number(ing.melted_weight) || 0;
                                }
                            });
                            ingots.sort((a, b) => {
                                const isASilver = isSilverIngot(a);
                                const isBSilver = isSilverIngot(b);
                                if (isASilver && !isBSilver) return 1;
                                if (!isASilver && isBSilver) return -1;
                                return 0;
                            });
                            r.delivery_ingots = ingots;
                            r.total_cost = totalCost;
                            r.gold_cost = goldCost;
                            r.silver_cost = silverCost;
                            r.gold_weight_grams = goldWeightGrams;
                            r.silver_weight_grams = silverWeightGrams;
                            r.net_profit = (Number(r.gold_payment || 0) + Number(r.silver_payment || 0)) - totalCost;
                            r.inputGold = r.gold_payment > 0 ? r.gold_payment : '';
                            r.inputSilver = r.silver_payment > 0 ? r.silver_payment : '';

                            r.avg_gold_cost_per_baht = goldRawWeightSum > 0 ? (goldBaseSum / goldRawWeightSum) : 0;

                            r.avg_silver_cost_per_kg = silverRawWeightSum > 0 ? (silverBaseSum / silverRawWeightSum) : 0;
                        });
                    }
                    deliveryRoundsHistory.value = rounds || [];

                    const epData = epRes ? epRes.data : null;
                    extraProfitSumForHistoryPeriod.value = epData ? epData.reduce((sum, item) => sum + Number(item.amount || 0), 0) : 0;
                } else {
                    deliveryRoundsHistory.value = [];
                    extraProfitSumForHistoryPeriod.value = 0;
                }

                await loadExtraProfits();
            } catch (err) {
                console.error("Error loading delivery data:", err);
            } finally {
                loadingDeliveryData.value = false;
                if (shouldScrollTop) {
                    nextTick(() => {
                        window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
                        document.documentElement.scrollTop = 0;
                        document.body.scrollTop = 0;
                    });
                }
            }
        };

        const loadExtraProfits = async () => {
            try {
                let query = supabase.from('extra_profits')
                    .select('*')
                    .order('profit_date', { ascending: false });

                if (extraProfitDateFilterMode.value !== 'all') {
                    let start = new Date();
                    let end = new Date();
                    start.setHours(0, 0, 0, 0);
                    end.setHours(23, 59, 59, 999);

                    if (extraProfitDateFilterMode.value === 'yesterday') {
                        start.setDate(start.getDate() - 1);
                        end.setDate(end.getDate() - 1);
                    } else if (extraProfitDateFilterMode.value === 'week') {
                        const day = start.getDay();
                        const diff = start.getDate() - day + (day === 0 ? -6 : 1); // Monday
                        start.setDate(diff);
                    } else if (extraProfitDateFilterMode.value === 'month') {
                        start.setDate(1);
                    } else if (extraProfitDateFilterMode.value === 'year') {
                        start.setMonth(0, 1);
                    } else if (extraProfitDateFilterMode.value === 'range') {
                        start = new Date(extraProfitStartDate.value + 'T00:00:00+07:00');
                        end = new Date(extraProfitEndDate.value + 'T23:59:59+07:00');
                    }

                    const startStr = getISODate(start);
                    const endStr = getISODate(end);
                    query = query.gte('profit_date', startStr).lte('profit_date', endStr);
                } else {
                    query = query.limit(30);
                }

                const { data, error } = await query;
                if (error) throw error;
                extraProfits.value = data || [];
            } catch (err) {
                console.error('Error loading extra profits:', err);
            }
        };

        const addExtraProfit = async () => {
            if (!newExtraProfit.value.profit_date || !newExtraProfit.value.amount) {
                alert('กรุณากรอกวันที่และจำนวนเงินให้ครบถ้วน');
                return;
            }
            try {
                const { data, error } = await supabase
                    .from('extra_profits')
                    .insert([{
                        profit_date: newExtraProfit.value.profit_date,
                        amount: parseFloat(newExtraProfit.value.amount),
                        note: newExtraProfit.value.note || ''
                    }])
                    .select();
                if (error) throw error;

                newExtraProfit.value.amount = '';
                newExtraProfit.value.note = '';
                await loadExtraProfits();
            } catch (err) {
                console.error('Error adding extra profit:', err);
                alert('เกิดข้อผิดพลาดในการบันทึกกำไรเพิ่มเติม: ' + err.message);
            }
        };

        const deleteExtraProfit = async (id) => {
            const confirmed = await showAppModal('confirm', 'ยืนยัน', 'ต้องการลบรายการกำไรเพิ่มเติมนี้ใช่หรือไม่?');
            if (!confirmed) return;
            try {
                const { error } = await supabase
                    .from('extra_profits')
                    .delete()
                    .eq('id', id);
                if (error) throw error;
                await loadExtraProfits();
            } catch (err) {
                console.error('Error deleting extra profit:', err);
                alert('เกิดข้อผิดพลาดในการลบ: ' + err.message);
            }
        };

        watch([stockDateFilterMode, stockStartDate, stockEndDate, historyDateFilterMode, historyStartDate, historyEndDate, historyStatusFilter, extraProfitDateFilterMode, extraProfitStartDate, extraProfitEndDate], () => {
            loadDeliveryData();
        });

        const historyGoldProfit = computed(() => {
            return deliveryRoundsHistory.value.reduce((sum, r) => {
                if (r.status === 'completed' || r.status === 'gold_completed') {
                    return sum + (Number(r.gold_payment || 0) - Number(r.gold_cost || 0));
                }
                return sum;
            }, 0);
        });

        const historySilverProfit = computed(() => {
            return deliveryRoundsHistory.value.reduce((sum, r) => {
                if (r.status === 'completed' || r.status === 'silver_completed') {
                    return sum + (Number(r.silver_payment || 0) - Number(r.silver_cost || 0));
                }
                return sum;
            }, 0);
        });

        const historyTotalProfit = computed(() => {
            return historyGoldProfit.value + historySilverProfit.value + extraProfitSumForHistoryPeriod.value;
        });

        const selectedStats = computed(() => {
            const selected = unsentTransactions.value.filter(i => selectedTransactionIds.value.includes(i.id));
            let totalWeight = 0;
            let weightedPercentSum = 0;
            let totalCost = 0;
            let basePriceWeightSum = 0;
            let basePriceSum = 0;

            selected.forEach(i => {
                const w = Number(i.weight) || 0;
                const p = Number(i.percent) || 0;
                const bp = Number(i.base_price) || 0;
                totalWeight += w;
                weightedPercentSum += (w * p);
                totalCost += Number(i.net_price) || 0;

                basePriceWeightSum += w;
                basePriceSum += (bp * w);
            });

            return {
                count: selected.length,
                weight: totalWeight,
                cost: totalCost,
                avgPercent: totalWeight > 0 ? (weightedPercentSum / totalWeight) : 0,
                avgBasePrice: basePriceWeightSum > 0 ? (basePriceSum / basePriceWeightSum) : 0
            };
        });

        const unsentCategorySearch = ref({
            'tong_tang': '',
            'tong_roop': '',
            'gold_99': '',
            'gold_1_98': '',
            'silver_99': '',
            'silver_1_98': ''
        });

        const getFilteredCategoryItems = (key) => {
            const group = groupedUnsent.value ? groupedUnsent.value[key] : null;
            if (!group || !group.items) return [];
            const query = (unsentCategorySearch.value && unsentCategorySearch.value[key]) ? unsentCategorySearch.value[key].trim().toLowerCase() : '';
            if (!query) return group.items;

            const queryNum = parseFloat(query);
            const isNum = !isNaN(queryNum);

            return group.items.filter(item => {
                if (!item) return false;
                const wNum = parseFloat(item.weight || 0);
                const wStr = String(item.weight || '');
                const wFixed = !isNaN(wNum) ? wNum.toFixed(2) : '';
                const details = (item.details || '').toLowerCase();
                const percent = String(item.percent || '');

                if (isNum && Math.abs(wNum - queryNum) < 0.001) return true;
                if (wStr.includes(query) || (wFixed && wFixed.includes(query))) return true;
                if (details.includes(query)) return true;
                if (percent.includes(query)) return true;

                return false;
            });
        };

        const quickTickCategorySearch = (key, event) => {
            const items = getFilteredCategoryItems(key);
            if (!items || items.length === 0) return;

            const firstUnticked = items.find(item => selectedTransactionIds.value && !selectedTransactionIds.value.includes(item.id));
            if (firstUnticked) {
                selectedTransactionIds.value.push(firstUnticked.id);
            }
            if (event && event.target && typeof event.target.select === 'function') {
                event.target.select();
            }
        };

        const getCategorySelectAllLabel = (key) => {
            const group = groupedUnsent.value ? groupedUnsent.value[key] : null;
            if (!group) return 'เลือกทั้งหมด';
            const query = (unsentCategorySearch.value && unsentCategorySearch.value[key]) ? unsentCategorySearch.value[key].trim() : '';
            const items = getFilteredCategoryItems(key);
            if (!items || items.length === 0) return query ? 'ไม่พบรายการ' : 'เลือกทั้งหมด';

            const allSelected = items.every(i => selectedTransactionIds.value && selectedTransactionIds.value.includes(i.id));
            if (query) {
                return allSelected ? 'เอาออกที่ค้นพบ' : `เลือกที่ค้นพบ (${items.length})`;
            }
            return allSelected ? 'เอาออกทั้งหมด' : 'เลือกทั้งหมด';
        };

        const toggleSelectAllCategory = (category) => {
            const group = groupedUnsent.value ? groupedUnsent.value[category] : null;
            if (!group) return;
            const items = getFilteredCategoryItems(category);
            if (!items) return;
            const itemIds = items.map(i => i.id);
            const allSelected = itemIds.length > 0 && itemIds.every(id => selectedTransactionIds.value && selectedTransactionIds.value.includes(id));

            if (allSelected) {
                selectedTransactionIds.value = selectedTransactionIds.value.filter(id => !itemIds.includes(id));
            } else {
                itemIds.forEach(id => {
                    if (!selectedTransactionIds.value.includes(id)) {
                        selectedTransactionIds.value.push(id);
                    }
                });
            }
        };

        const createIngot = async () => {
            if (selectedTransactionIds.value.length === 0) {
                await showAppModal('alert', 'แจ้งเตือน', 'กรุณาเลือกรายการที่ต้องการหลอม');
                return;
            }

            const selectedItems = unsentTransactions.value.filter(i => selectedTransactionIds.value.includes(i.id));
            const hasSilver = selectedItems.some(i => i.type === 'silver');
            const hasGold = selectedItems.some(i => i.type !== 'silver');

            let type = 'gold';
            if (hasSilver && !hasGold) type = 'silver';
            else if (hasSilver && hasGold) {
                const confirmed = await showAppModal('confirm', 'ยืนยัน', 'คุณเลือกทั้งเงินและทองรวมกัน ต้องการหลอมรวมกันจริงๆ ใช่หรือไม่?');
                if (!confirmed) return;

                const userInput = await showAppModal('prompt', 'ระบุประเภท', 'กรุณาระบุประเภทก้อนหลอม (พิมพ์ gold หรือ silver):', [
                    { label: 'ประเภท (gold/silver)', type: 'text', defaultValue: 'gold' }
                ]);
                if (!userInput) return;
                type = userInput;
            }
            const isAllTongTang = selectedItems.every(i => i.type === 'tong_tang');
            const isAllTongRoop = selectedItems.every(i => i.type === 'tong_roop' || i.type === 'redeem');
            const hasTongRoop = selectedItems.some(i => i.type === 'tong_roop' || i.type === 'redeem');

            let category = type === 'silver'
                ? 'กำลังหลอม (เงิน)'
                : (isAllTongRoop
                    ? 'กำลังหลอม (ทองรูปพรรณ/ไถ่ถอน)'
                    : (hasTongRoop
                        ? 'กำลังหลอม (ทองรูปพรรณรวม)'
                        : (isAllTongTang ? 'กำลังหลอม (ทองคำแท่ง)' : 'กำลังหลอม (ทอง)')));

            loadingDeliveryData.value = true;
            try {
                // Insert Ingot with 'melting' status
                const { data: ingotData, error: ingotError } = await supabase.from('delivery_ingots').insert([{
                    category: category,
                    status: 'melting'
                }]).select();

                if (ingotError) throw ingotError;
                const newIngotId = ingotData[0].id;

                // Update transactions
                const txIds = [...selectedTransactionIds.value];
                const { error: txError } = await supabase.from('transactions').update({ ingot_id: newIngotId }).in('id', txIds);
                if (txError) throw txError;

                selectedTransactionIds.value = [];
                await loadDeliveryData();

                pushDeliveryUndo({
                    type: 'create_ingot',
                    title: `หลอมรายการ (${txIds.length} รายการ)`,
                    undo: async () => {
                        await supabase.from('transactions').update({ ingot_id: null }).in('id', txIds);
                        await supabase.from('delivery_ingots').delete().eq('id', newIngotId);
                    }
                });
            } catch (err) {
                console.error("Error creating ingot:", err);
                await showAppModal('alert', 'ผิดพลาด', 'เกิดข้อผิดพลาด: ' + err.message);
                loadingDeliveryData.value = false;
            }
        };

        const completeMelting = async (ingot) => {
            // 1. Fetch fresh linked transactions to ensure accurate calculations
            let txs = [];
            try {
                const { data: linkedTxs, error: txFetchErr } = await supabase
                    .from('transactions')
                    .select('*')
                    .eq('ingot_id', ingot.id);
                if (!txFetchErr && linkedTxs && linkedTxs.length > 0) {
                    txs = linkedTxs;
                } else if (ingot.transactions && Array.isArray(ingot.transactions)) {
                    txs = ingot.transactions;
                }
            } catch (e) {
                console.warn('Could not fetch linked transactions:', e);
                txs = ingot.transactions || [];
            }

            const isAllTongTang = txs.length > 0 && txs.every(i => i.type === 'tong_tang');
            const hasTongRoop = (ingot.category && (ingot.category.includes('ทองรูปพรรณ') || ingot.category.includes('ไถ่ถอน'))) ||
                (txs.length > 0 && txs.some(i => i.type === 'tong_roop' || i.type === 'redeem'));

            const rawWeight = txs.reduce((sum, t) => sum + Number(t.weight || 0), 0) || Number(ingot.raw_weight || 0);
            const totalCost = txs.reduce((sum, t) => sum + Number(t.net_price || 0), 0) || Number(ingot.total_cost || 0);
            let sumWP = 0, sumWBP = 0;
            txs.forEach(t => {
                const w = Number(t.weight || 0);
                sumWP += (w * Number(t.percent || 0));
                sumWBP += (w * Number(t.base_price || 0));
            });
            const avgPercent = rawWeight > 0 ? (sumWP / rawWeight) : Number(ingot.avg_percent || 0);
            const avgBasePrice = rawWeight > 0 ? (sumWBP / rawWeight) : Number(ingot.avg_base_price || 0);

            const defaultWeight = rawWeight > 0 ? parseFloat(rawWeight.toFixed(2)) : (ingot.raw_weight > 0 ? parseFloat(ingot.raw_weight.toFixed(2)) : '');
            let defaultPercent = '';
            if (isAllTongTang) {
                defaultPercent = '96.5';
            } else if (avgPercent > 0) {
                defaultPercent = parseFloat(avgPercent.toFixed(2));
            }

            const isSilver = ingot.category && (ingot.category.includes('เงิน') || ingot.category === 'silver' || txs.some(t => t.type === 'silver'));

            // Prepare modal fields
            const modalFields = [
                { label: 'น้ำหนักหลังหลอม (กรัม)', type: 'number', defaultValue: defaultWeight },
                { label: 'เปอร์เซ็นต์หลังหลอม (%)', type: 'number', defaultValue: defaultPercent }
            ];

            // แสดงตัวเลือกปลายทางหลังหลอมเฉพาะกรณีทองรูปพรรณ/ไถ่ถอน
            if (!isSilver && hasTongRoop) {
                modalFields.push({
                    label: 'ปลายทางหลังหลอม',
                    type: 'select',
                    defaultValue: 'stock_1_98',
                    options: [
                        { value: 'stock_1_98', label: '📥 บันทึกเข้าสต็อกทองรอหลอม (1-98%)' },
                        { value: 'delivery', label: '📦 ก้อนรอส่งสมาคม' }
                    ]
                });
            }

            const inputs = await showAppModal('prompt', 'ข้อมูลก้อนหลอม', 'กรุณาระบุน้ำหนักและเปอร์เซ็นต์ของก้อนที่หลอมเสร็จแล้ว:', modalFields);

            if (!inputs || inputs.length < 2) return;
            const weightInput = String(inputs[0] != null ? inputs[0] : '').trim().replace(',', '.');
            const percentInput = String(inputs[1] != null ? inputs[1] : '').trim().replace(',', '.');
            const destination = (!isSilver && hasTongRoop && inputs.length >= 3) ? inputs[2] : (isSilver ? 'storage' : 'delivery');

            if (!weightInput || !percentInput) return;
            const meltedWeightNum = parseFloat(weightInput);
            const meltedPercentNum = parseFloat(percentInput);

            if (isNaN(meltedWeightNum) || meltedWeightNum <= 0) {
                await showAppModal('alert', 'ข้อมูลไม่ถูกต้อง', 'กรุณาระบุน้ำหนักที่ถูกต้อง (ต้องมากกว่า 0)');
                return;
            }
            if (isNaN(meltedPercentNum) || meltedPercentNum <= 0 || meltedPercentNum > 100) {
                await showAppModal('alert', 'ข้อมูลไม่ถูกต้อง', 'กรุณาระบุเปอร์เซ็นต์ที่ถูกต้อง (1 - 100%)');
                return;
            }

            const prevStatus = ingot.status || 'melting';
            const prevCategory = ingot.category;
            const prevWeight = ingot.melted_weight;
            const prevPercent = ingot.melted_percent;
            const targetId = ingot.id;

            loadingDeliveryData.value = true;
            try {
                if (!isSilver && destination === 'stock_1_98') {
                    // === FLOW B: หลอมเข้าสู่สต็อกทอง 1-98% ในสต็อกรอหลอมประจำวัน ===
                    const txIds = txs.map(t => t.id);

                    // 1. อัปเดตสถานะ Ingot เป็น 'melted_to_stock'
                    const { error: updateError } = await supabase.from('delivery_ingots').update({
                        category: 'หลอมเข้าสต็อก (ทอง 1-98%)',
                        status: 'melted_to_stock',
                        melted_weight: meltedWeightNum,
                        melted_percent: meltedPercentNum
                    }).eq('id', targetId);

                    if (updateError) throw updateError;

                    // 2. สร้าง Transaction ใหม่ประเภท tong_lom เข้าสต็อกรอหลอม (กำหนด id_card/phone เป็น INTERNAL เพื่อไม่ให้ปนในยอดซื้อขาย)
                    const newTxData = {
                        type: 'tong_lom',
                        customer_name: 'หลอมภายในร้าน (ทองรูปพรรณ/ไถ่ถอน)',
                        id_card: 'INTERNAL_MELT',
                        phone: 'INTERNAL',
                        weight: meltedWeightNum,
                        percent: meltedPercentNum,
                        base_price: avgBasePrice,
                        net_price: totalCost,
                        transfer_amount: 0,
                        premium_amount: 0,
                        details: `หลอมจากทองรูปพรรณ/ไถ่ถอน (${txs.length} รายการ, นน.เดิม ${rawWeight.toFixed(2)}g)`,
                        in_showcase: false,
                        ingot_id: null,
                        created_at: new Date().toISOString()
                    };

                    const { data: newTx, error: newTxErr } = await supabase.from('transactions').insert([newTxData]).select();
                    if (newTxErr) throw newTxErr;
                    const createdTxId = newTx && newTx[0] ? newTx[0].id : null;

                    await loadDeliveryData();

                    // 3. รองรับการกดย้อนกลับ (Undo)
                    pushDeliveryUndo({
                        type: 'melt_to_stock',
                        title: `หลอมเข้าสต็อกทอง (1-98%): ${meltedWeightNum}g (${meltedPercentNum}%)`,
                        undo: async () => {
                            if (createdTxId) {
                                await supabase.from('transactions').delete().eq('id', createdTxId);
                            }
                            await supabase.from('delivery_ingots').update({
                                category: prevCategory,
                                status: prevStatus,
                                melted_weight: prevWeight,
                                melted_percent: prevPercent
                            }).eq('id', targetId);
                            if (txIds.length > 0) {
                                await supabase.from('transactions').update({ ingot_id: targetId }).in('id', txIds);
                            }
                            await loadDeliveryData();
                        }
                    });

                    // 4. แสดงสรุปผลและน้ำหนักที่สูญเสีย (Loss)
                    const lossWeight = rawWeight - meltedWeightNum;
                    const lossPercent = rawWeight > 0 ? ((lossWeight / rawWeight) * 100).toFixed(2) : 0;
                    let summaryMsg = `บันทึกก้อนทองหลอมเข้า "สต็อกของทอง (1-98%)" เรียบร้อยแล้ว\n\n` +
                        `• น้ำหนักหลังหลอม: ${meltedWeightNum.toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2})} กรัม\n` +
                        `• เปอร์เซ็นต์หลังหลอม: ${meltedPercentNum}%\n` +
                        `• ต้นทุนรวม: ${formatCurrency(totalCost)} บาท`;
                    if (lossWeight !== 0) {
                        summaryMsg += `\n• น้ำหนัก${lossWeight > 0 ? 'หายไป (Loss)' : 'เพิ่มขึ้น'}: ${Math.abs(lossWeight).toFixed(2)} กรัม (${Math.abs(lossPercent)}%)`;
                    }
                    await showAppModal('alert', 'หลอมเข้าสต็อกสำเร็จ', summaryMsg);

                } else {
                    // === FLOW ส่งสมาคม หรือ ก้อนเงิน ===
                    let newCategory = 'silver';
                    if (!isSilver) {
                        const p = meltedPercentNum;
                        if (p >= 60) newCategory = 'gold_60_100';
                        else if (p >= 30) newCategory = 'gold_30_59';
                        else newCategory = 'gold_20_29';
                    }

                    const newStatus = isSilver ? 'stored' : 'completed';
                    const { error: updateError } = await supabase.from('delivery_ingots').update({
                        category: newCategory,
                        status: newStatus,
                        melted_weight: meltedWeightNum,
                        melted_percent: meltedPercentNum
                    }).eq('id', ingot.id);

                    if (updateError) throw updateError;

                    await loadDeliveryData();

                    pushDeliveryUndo({
                        type: 'complete_melting',
                        title: `หลอมเสร็จ: ${ingot.category || (isSilver ? 'ก้อนเงิน' : 'ก้อนทอง')} (${meltedWeightNum}g)`,
                        undo: async () => {
                            await supabase.from('delivery_ingots').update({
                                category: prevCategory,
                                status: prevStatus,
                                melted_weight: prevWeight,
                                melted_percent: prevPercent
                            }).eq('id', targetId);
                        }
                    });

                    if (isSilver) {
                        ingotViewTab.value = 'storage';
                        await showAppModal('alert', 'หลอมก้อนเงินสำเร็จ', 'บันทึกก้อนเงินเข้า "คลังก้อนเงินจัดเก็บ" เรียบร้อยแล้ว\n\nสามารถเลือกจัดส่งสมาคมได้ในภายหลัง');
                    }
                }
            } catch (err) {
                console.error("Error completing melting:", err);
                await showAppModal('alert', 'ผิดพลาด', 'เกิดข้อผิดพลาด: ' + err.message);
                loadingDeliveryData.value = false;
            }
        };

        const markAsShowcase = async () => {
            if (selectedTransactionIds.value.length === 0) {
                await showAppModal('alert', 'แจ้งเตือน', 'กรุณาเลือกรายการที่ต้องการเก็บโชว์ในตู้');
                return;
            }

            const productName = await showAppModal('prompt', 'โชว์ในตู้', `ต้องการเก็บรายการที่เลือกจำนวน ${selectedTransactionIds.value.length} รายการเข้าตู้โชว์\n\nกรุณาระบุชื่อสินค้า (สามารถเว้นว่างได้):`, [
                { label: 'ชื่อสินค้า', type: 'text', defaultValue: '' }
            ]);

            if (typeof productName !== 'string') return;

            const targetTxIds = [...selectedTransactionIds.value];

            loadingDeliveryData.value = true;
            try {
                const updateData = { in_showcase: true };
                if (productName.trim() !== '') {
                    updateData.details = productName.trim();
                }
                const { error } = await supabase.from('transactions').update(updateData).in('id', targetTxIds);
                if (error) throw error;
                selectedTransactionIds.value = [];
                await loadDeliveryData();

                pushDeliveryUndo({
                    type: 'mark_as_showcase',
                    title: `เก็บเข้าตู้โชว์ (${targetTxIds.length} รายการ)`,
                    undo: async () => {
                        await supabase.from('transactions').update({ in_showcase: false, details: null }).in('id', targetTxIds);
                    }
                });
            } catch (err) {
                console.error("Error setting showcase:", err);
                await showAppModal('alert', 'ผิดพลาด', 'เกิดข้อผิดพลาด: ' + err.message);
                loadingDeliveryData.value = false;
            }
        };

        const markAsOther = async () => {
            if (selectedTransactionIds.value.length === 0) {
                await showAppModal('alert', 'แจ้งเตือน', 'กรุณาเลือกรายการที่ต้องการจัดการ');
                return;
            }

            const reason = await showAppModal('prompt', 'เอาทองไปไหน?', 'โปรดระบุรายละเอียด (เช่น ส่งคืนลูกค้า, ขายออก, อื่นๆ):', [
                { label: 'รายละเอียด', type: 'text', defaultValue: '' }
            ]);

            if (!reason || typeof reason !== 'string' || reason.trim() === '') return;

            loadingDeliveryData.value = true;
            try {
                const selectedItems = unsentTransactions.value.filter(i => selectedTransactionIds.value.includes(i.id));
                const totalCost = selectedItems.reduce((sum, i) => sum + Number(i.net_price), 0);
                const totalWeight = selectedItems.reduce((sum, i) => sum + Number(i.weight), 0);

                const { data: roundData, error: roundError } = await supabase.from('delivery_rounds').insert([{
                    status: 'completed',
                    gold_payment: totalCost,
                    created_at: new Date().toISOString()
                }]).select();

                if (roundError) throw roundError;
                const roundId = roundData[0].id;

                const { data: ingotData, error: ingotError } = await supabase.from('delivery_ingots').insert([{
                    category: `อื่นๆ: ${reason}`,
                    melted_weight: totalWeight,
                    melted_percent: 0,
                    round_id: roundId
                }]).select();

                if (ingotError) throw ingotError;
                const ingotId = ingotData[0].id;

                const { error: txError } = await supabase.from('transactions').update({ ingot_id: ingotId }).in('id', selectedTransactionIds.value);
                if (txError) throw txError;

                await loadDeliveryData();
            } catch (err) {
                console.error("Error setting other purpose:", err);
                await showAppModal('alert', 'ผิดพลาด', 'เกิดข้อผิดพลาด: ' + err.message);
                loadingDeliveryData.value = false;
            }
        };

        const markAsSoldFromShowcase = async () => {
            if (selectedTransactionIds.value.length === 0) {
                await showAppModal('alert', 'แจ้งเตือน', 'กรุณาเลือกรายการที่ต้องการขายออก');
                return;
            }

            const sellingPriceInput = await showAppModal('prompt', 'ขายออก', 'โปรดระบุยอดเงินสุทธิที่ขายได้ทั้งหมด (บาท):', [
                { label: 'ยอดเงินที่ขายได้', type: 'number', defaultValue: '' }
            ]);

            if (sellingPriceInput === null || sellingPriceInput === '') return;
            const sellingPrice = Number(sellingPriceInput);
            if (isNaN(sellingPrice) || sellingPrice < 0) {
                await showAppModal('alert', 'ผิดพลาด', 'ยอดเงินไม่ถูกต้อง');
                return;
            }

            loadingDeliveryData.value = true;
            try {
                const selectedItems = unsentTransactions.value.filter(i => selectedTransactionIds.value.includes(i.id));
                const totalWeight = selectedItems.reduce((sum, i) => sum + Number(i.weight), 0);
                const isSilver = selectedItems[0]?.type === 'silver';

                // Find existing round for today's showcase sales
                const todayStart = new Date();
                todayStart.setHours(0, 0, 0, 0);
                const todayEnd = new Date();
                todayEnd.setHours(23, 59, 59, 999);

                const { data: todayRounds } = await supabase.from('delivery_rounds')
                    .select('*, delivery_ingots(*)')
                    .gte('created_at', todayStart.toISOString())
                    .lte('created_at', todayEnd.toISOString())
                    .eq('status', 'completed');

                let targetRound = null;
                if (todayRounds && todayRounds.length > 0) {
                    targetRound = todayRounds.find(r =>
                        r.delivery_ingots.length > 0 &&
                        r.delivery_ingots.every(ing => ing.category.startsWith('ขายออก'))
                    );
                }

                let roundId;
                if (targetRound) {
                    roundId = targetRound.id;
                    const { error: updateError } = await supabase.from('delivery_rounds').update({
                        gold_payment: Number(targetRound.gold_payment || 0) + (isSilver ? 0 : sellingPrice),
                        silver_payment: Number(targetRound.silver_payment || 0) + (isSilver ? sellingPrice : 0)
                    }).eq('id', roundId);
                    if (updateError) throw updateError;
                } else {
                    const { data: roundData, error: roundError } = await supabase.from('delivery_rounds').insert([{
                        status: 'completed',
                        gold_payment: isSilver ? 0 : sellingPrice,
                        silver_payment: isSilver ? sellingPrice : 0,
                        created_at: new Date().toISOString()
                    }]).select();
                    if (roundError) throw roundError;
                    roundId = roundData[0].id;
                }

                const { data: ingotData, error: ingotError } = await supabase.from('delivery_ingots').insert([{
                    category: isSilver ? `ขายออก (ตู้โชว์) [เงิน]` : `ขายออก (ตู้โชว์)`,
                    melted_weight: totalWeight,
                    melted_percent: 0,
                    round_id: roundId
                }]).select();

                if (ingotError) throw ingotError;
                const ingotId = ingotData[0].id;

                const { error: txError } = await supabase.from('transactions').update({ ingot_id: ingotId, in_showcase: false }).in('id', selectedTransactionIds.value);
                if (txError) throw txError;

                await loadDeliveryData();
            } catch (err) {
                console.error("Error selling from showcase:", err);
                await showAppModal('alert', 'ผิดพลาด', 'เกิดข้อผิดพลาด: ' + err.message);
                loadingDeliveryData.value = false;
            }
        };

        const removeFromShowcase = async () => {
            if (selectedTransactionIds.value.length === 0) {
                await showAppModal('alert', 'แจ้งเตือน', 'กรุณาเลือกรายการที่ต้องการย้ายกลับคิวรอหลอม');
                return;
            }
            const confirmed = await showAppModal('confirm', 'ยืนยัน', `ต้องการย้ายรายการที่เลือกจำนวน ${selectedTransactionIds.value.length} รายการกลับไปคิวรอหลอม ใช่หรือไม่?`);
            if (!confirmed) return;

            const targetTxIds = [...selectedTransactionIds.value];
            loadingDeliveryData.value = true;
            try {
                const { error } = await supabase.from('transactions').update({ in_showcase: false }).in('id', targetTxIds);
                if (error) throw error;
                selectedTransactionIds.value = [];
                await loadDeliveryData();

                pushDeliveryUndo({
                    type: 'remove_from_showcase',
                    title: `ย้ายกลับจากตู้โชว์ (${targetTxIds.length} รายการ)`,
                    undo: async () => {
                        await supabase.from('transactions').update({ in_showcase: true }).in('id', targetTxIds);
                    }
                });
            } catch (err) {
                console.error("Error restoring from showcase:", err);
                await showAppModal('alert', 'ผิดพลาด', 'เกิดข้อผิดพลาด: ' + err.message);
                loadingDeliveryData.value = false;
            }
        };

        const deleteIngot = async (ingotId) => {
            const confirmed = await showAppModal('confirm', 'ยืนยัน', 'ต้องการลบก้อนนี้และคืนของเข้าสต็อกใช่หรือไม่?');
            if (!confirmed) return;

            const found = pendingIngots.value.find(i => i.id === ingotId) || meltingIngots.value.find(i => i.id === ingotId);
            loadingDeliveryData.value = true;
            try {
                const { data: linkedTxs } = await supabase.from('transactions').select('id').eq('ingot_id', ingotId);
                const txIds = linkedTxs ? linkedTxs.map(t => t.id) : [];

                const { error } = await supabase.from('delivery_ingots').delete().eq('id', ingotId);
                if (error) throw error;
                await loadDeliveryData();

                if (found) {
                    pushDeliveryUndo({
                        type: 'delete_ingot',
                        title: `ลบก้อนหลอม: ${found.category || 'ก้อนหลอม'}`,
                        undo: async () => {
                            await supabase.from('delivery_ingots').insert([{
                                id: found.id,
                                category: found.category,
                                status: found.status || 'melting',
                                melted_weight: found.melted_weight,
                                melted_percent: found.melted_percent,
                                round_id: found.round_id,
                                created_at: found.created_at
                            }]);
                            if (txIds.length > 0) {
                                await supabase.from('transactions').update({ ingot_id: found.id }).in('id', txIds);
                            }
                        }
                    });
                }
            } catch (err) {
                console.error("Error deleting ingot:", err);
                loadingDeliveryData.value = false;
            }
        };

        const revertIngotToMelting = async (ingot) => {
            const confirmed = await showAppModal('confirm', 'ยืนยัน', 'ต้องการนำก้อนหลอมนี้กลับไปเป็นก้อนกำลังหลอมใช่หรือไม่?');
            if (!confirmed) return;
            loadingDeliveryData.value = true;
            try {
                const ingotId = typeof ingot === 'object' ? ingot.id : ingot;
                let isSilver = false;
                if (typeof ingot === 'object') {
                    isSilver = ingot.category === 'silver' || (ingot.category && ingot.category.includes('เงิน')) || (ingot.transactions && ingot.transactions.some(t => t.type === 'silver'));
                } else {
                    const found = pendingIngots.value.find(i => i.id === ingotId);
                    if (found) {
                        isSilver = found.category === 'silver' || (found.category && found.category.includes('เงิน')) || (found.transactions && found.transactions.some(t => t.type === 'silver'));
                    }
                }

                const targetIngot = typeof ingot === 'object' ? ingot : pendingIngots.value.find(i => i.id === ingotId);
                const prevStatus = targetIngot && targetIngot.status ? targetIngot.status : 'completed';
                const prevCategory = targetIngot ? targetIngot.category : (isSilver ? 'silver' : 'gold');
                const prevWeight = targetIngot ? targetIngot.melted_weight : null;
                const prevPercent = targetIngot ? targetIngot.melted_percent : null;

                const revertCategory = isSilver ? 'กำลังหลอม (เงิน)' : 'กำลังหลอม (ทอง)';

                const { error } = await supabase
                    .from('delivery_ingots')
                    .update({
                        status: 'melting',
                        category: revertCategory,
                        melted_weight: null,
                        melted_percent: null
                    })
                    .eq('id', ingotId);

                if (error) throw error;

                const idx = selectedCompletedIngotIds.value.indexOf(ingotId);
                if (idx !== -1) {
                    selectedCompletedIngotIds.value.splice(idx, 1);
                }
                const sIdx = selectedStoredIngotIds.value.indexOf(ingotId);
                if (sIdx !== -1) {
                    selectedStoredIngotIds.value.splice(sIdx, 1);
                }

                await loadDeliveryData();

                pushDeliveryUndo({
                    type: 'revert_ingot_to_melting',
                    title: `ย้ายก้อนหลอมกลับไปเป็นกำลังหลอม`,
                    undo: async () => {
                        await supabase.from('delivery_ingots').update({
                            status: prevStatus,
                            category: prevCategory,
                            melted_weight: prevWeight,
                            melted_percent: prevPercent
                        }).eq('id', ingotId);
                    }
                });
            } catch (err) {
                console.error("Error reverting ingot to melting:", err);
                await showAppModal('alert', 'ผิดพลาด', 'เกิดข้อผิดพลาด: ' + err.message);
                loadingDeliveryData.value = false;
            }
        };

        // --- Silver Storage Actions ---
        const moveToStorage = async (ingot) => {
            const confirmed = await showAppModal('confirm', 'ย้ายไปคลังจัดเก็บ', 'ต้องการย้ายก้อนเงินนี้เข้า "คลังก้อนเงินจัดเก็บ" เพื่อส่งสมาคมในภายหลังใช่หรือไม่?');
            if (!confirmed) return;

            loadingDeliveryData.value = true;
            try {
                const ingotId = typeof ingot === 'object' ? ingot.id : ingot;
                const prevStatus = typeof ingot === 'object' && ingot.status ? ingot.status : 'completed';
                const { error } = await supabase.from('delivery_ingots').update({
                    status: 'stored'
                }).eq('id', ingotId);

                if (error) throw error;

                const idx = selectedCompletedIngotIds.value.indexOf(ingotId);
                if (idx !== -1) selectedCompletedIngotIds.value.splice(idx, 1);

                await loadDeliveryData();

                pushDeliveryUndo({
                    type: 'move_to_storage',
                    title: `ย้ายก้อนเงินเข้าคลังจัดเก็บ`,
                    undo: async () => {
                        await supabase.from('delivery_ingots').update({
                            status: prevStatus
                        }).eq('id', ingotId);
                    }
                });

                await showAppModal('alert', 'สำเร็จ', 'ย้ายก้อนเงินเข้าคลังจัดเก็บเรียบร้อยแล้ว');
            } catch (err) {
                console.error("Error moving to storage:", err);
                await showAppModal('alert', 'ผิดพลาด', 'เกิดข้อผิดพลาด: ' + err.message);
                loadingDeliveryData.value = false;
            }
        };

        const moveToDelivery = async (ingot) => {
            let ids = [];
            if (ingot && ingot.id) {
                ids = [ingot.id];
            } else if (Array.isArray(ingot)) {
                ids = ingot;
            } else if (selectedStoredIngotIds.value.length > 0) {
                ids = [...selectedStoredIngotIds.value];
            } else if (storedSilverIngots.value.length > 0) {
                ids = storedSilverIngots.value.map(i => i.id);
            }

            if (ids.length === 0) {
                await showAppModal('alert', 'แจ้งเตือน', 'กรุณาเลือกก้อนเงินที่ต้องการย้ายไปส่งสมาคม');
                return;
            }

            const confirmed = await showAppModal('confirm', 'ย้ายไปรอส่งสมาคม', `ต้องการย้ายก้อนเงินจำนวน ${ids.length} ก้อน ไปยัง "ก้อนรอส่งสมาคม" ใช่หรือไม่?`);
            if (!confirmed) return;

            const movedIds = [...ids];
            loadingDeliveryData.value = true;
            try {
                const { error } = await supabase.from('delivery_ingots').update({
                    status: 'completed'
                }).in('id', movedIds);

                if (error) throw error;

                selectedStoredIngotIds.value = selectedStoredIngotIds.value.filter(id => !movedIds.includes(id));

                await loadDeliveryData();
                ingotViewTab.value = 'delivery';

                pushDeliveryUndo({
                    type: 'move_to_delivery',
                    title: `ย้ายก้อนเงิน ${movedIds.length} ก้อนไปรอส่งสมาคม`,
                    undo: async () => {
                        await supabase.from('delivery_ingots').update({
                            status: 'stored'
                        }).in('id', movedIds);
                    }
                });

                await showAppModal('alert', 'สำเร็จ', `ย้ายก้อนเงินจำนวน ${movedIds.length} ก้อน ไปยัง "ก้อนรอส่งสมาคม" เรียบร้อยแล้ว`);
            } catch (err) {
                console.error("Error moving to delivery:", err);
                await showAppModal('alert', 'ผิดพลาด', 'เกิดข้อผิดพลาด: ' + err.message);
                loadingDeliveryData.value = false;
            }
        };

        const deliverSelectedStoredSilver = async () => {
            const ingotsToSend = selectedStoredIngotIds.value.length > 0 ? 
                storedSilverIngots.value.filter(i => selectedStoredIngotIds.value.includes(i.id)) : 
                storedSilverIngots.value;

            if (ingotsToSend.length === 0) {
                await showAppModal('alert', 'แจ้งเตือน', 'ไม่มีก้อนเงินในคลังสำหรับจัดส่ง');
                return;
            }

            const inputs = await showAppModal('prompt', 'จัดส่งก้อนเงินรอบนี้', `ต้องการส่งก้อนเงินจำนวน ${ingotsToSend.length} ก้อนไปยังสมาคม\n\nกรุณาเลือกวันที่จัดส่ง และชื่อผู้ส่ง:`, [
                { label: 'วันที่จัดส่ง', type: 'date', defaultValue: new Date().toLocaleDateString('en-CA') },
                { label: 'ชื่อผู้ส่ง', type: 'text', defaultValue: '' }
            ]);

            if (!inputs || inputs.length < 2) return;
            const dateInput = inputs[0];
            const senderName = inputs[1] || '';
            if (!dateInput) return;

            let createdAtIso = new Date().toISOString();
            if (dateInput) {
                const dateObj = new Date(dateInput);
                const now = new Date();
                dateObj.setHours(now.getHours(), now.getMinutes(), now.getSeconds());
                createdAtIso = dateObj.toISOString();
            }

            loadingDeliveryData.value = true;
            try {
                const { data: roundData, error: roundError } = await supabase.from('delivery_rounds').insert([{
                    status: 'pending',
                    created_at: createdAtIso,
                    sender_name: senderName || null
                }]).select();
                if (roundError) throw roundError;
                const targetRoundId = roundData[0].id;

                const ingotIds = ingotsToSend.map(i => i.id);
                const { error: updateError } = await supabase.from('delivery_ingots').update({
                    round_id: targetRoundId,
                    status: 'completed'
                }).in('id', ingotIds);

                if (updateError) throw updateError;

                selectedStoredIngotIds.value = [];
                await loadDeliveryData();

                pushDeliveryUndo({
                    type: 'deliver_stored_silver',
                    title: `จัดส่งก้อนเงินจากคลัง (${ingotIds.length} ก้อน)`,
                    undo: async () => {
                        await supabase.from('delivery_ingots').update({ round_id: null, status: 'stored' }).in('id', ingotIds);
                        const { data: rem } = await supabase.from('delivery_ingots').select('id').eq('round_id', targetRoundId);
                        if (!rem || rem.length === 0) {
                            await supabase.from('delivery_rounds').delete().eq('id', targetRoundId);
                        }
                        await loadDeliveryData();
                    }
                });

                await showAppModal('alert', 'สำเร็จ', `สร้างรอบส่งสมาคมสำหรับก้อนเงินจำนวน ${ingotIds.length} ก้อน เรียบร้อยแล้ว`);
            } catch (err) {
                console.error("Error delivering stored silver:", err);
                await showAppModal('alert', 'ผิดพลาด', 'เกิดข้อผิดพลาด: ' + err.message);
                loadingDeliveryData.value = false;
            }
        };


        const createDeliveryRound = async () => {
            if (completedIngots.value.length === 0) {
                await showAppModal('alert', 'แจ้งเตือน', 'ไม่มีก้อนหลอมให้ส่ง');
                return;
            }

            const inputs = await showAppModal('prompt', 'จัดส่งรอบนี้', 'กรุณาเลือกวันที่จัดส่ง และชื่อผู้ส่ง:', [
                { label: 'วันที่จัดส่ง', type: 'date', defaultValue: new Date().toLocaleDateString('en-CA') },
                { label: 'ชื่อผู้ส่ง', type: 'text', defaultValue: '' }
            ]);

            if (!inputs || inputs.length < 2) return; // User cancelled
            const dateInput = inputs[0];
            const senderName = inputs[1] || '';

            if (!dateInput) return;

            // Allow override of created_at
            let createdAtIso = new Date().toISOString();
            if (dateInput) {
                const dateObj = new Date(dateInput);
                const now = new Date();
                dateObj.setHours(now.getHours(), now.getMinutes(), now.getSeconds());
                createdAtIso = dateObj.toISOString();
            }

            loadingDeliveryData.value = true;
            try {
                const { data: roundData, error: roundError } = await supabase.from('delivery_rounds').insert([{
                    status: 'pending',
                    created_at: createdAtIso,
                    sender_name: senderName || null
                }]).select();
                if (roundError) throw roundError;
                const targetRoundId = roundData[0].id;

                const ingotsToSend = selectedCompletedIngotIds.value.length > 0 ? 
                    completedIngots.value.filter(i => selectedCompletedIngotIds.value.includes(i.id)) : 
                    completedIngots.value;
                    
                const ingotIds = ingotsToSend.map(i => i.id);
                const { error: updateError } = await supabase.from('delivery_ingots').update({ round_id: targetRoundId }).in('id', ingotIds);
                
                // Clear selection after sending
                selectedCompletedIngotIds.value = [];
                if (updateError) throw updateError;

                await loadDeliveryData();

                pushDeliveryUndo({
                    type: 'create_delivery_round',
                    title: `สร้างรอบส่งสมาคม (${ingotIds.length} ก้อน)`,
                    undo: async () => {
                        await supabase.from('delivery_ingots').update({ round_id: null }).in('id', ingotIds);
                        const { data: rem } = await supabase.from('delivery_ingots').select('id').eq('round_id', targetRoundId);
                        if (!rem || rem.length === 0) {
                            await supabase.from('delivery_rounds').delete().eq('id', targetRoundId);
                        }
                        await loadDeliveryData();
                    }
                });
            } catch (err) {
                console.error("Error creating round:", err);
                alert('เกิดข้อผิดพลาด: ' + err.message);
                loadingDeliveryData.value = false;
            }
        };

        const getRoundCurrentGold = (round) => {
            if (round.inputGold !== '' && round.inputGold != null) return Number(round.inputGold) || 0;
            return Number(round.gold_payment) || 0;
        };

        const getRoundCurrentSilver = (round) => {
            if (round.inputSilver !== '' && round.inputSilver != null) return Number(round.inputSilver) || 0;
            return Number(round.silver_payment) || 0;
        };

        const roundHasGold = (round) => {
            if (!round) return false;
            if (Number(round.gold_payment || 0) > 0) return true;
            if (Number(round.gold_weight_grams || 0) > 0) return true;
            if (Number(round.gold_cost || 0) > 0) return true;
            if (round.delivery_ingots && round.delivery_ingots.length > 0) {
                return round.delivery_ingots.some(i => isGoldIngot(i));
            }
            return false;
        };

        const roundHasSilver = (round) => {
            if (!round) return false;
            if (Number(round.silver_payment || 0) > 0) return true;
            if (Number(round.silver_weight_grams || 0) > 0) return true;
            if (Number(round.silver_cost || 0) > 0) return true;
            if (round.delivery_ingots && round.delivery_ingots.length > 0) {
                return round.delivery_ingots.some(i => isSilverIngot(i));
            }
            return false;
        };

        const isGoldCompleted = (round) => {
            return round.status === 'completed' || round.status === 'gold_completed';
        };

        const isSilverCompleted = (round) => {
            return round.status === 'completed' || round.status === 'silver_completed';
        };

        const isRoundFullyCompleted = (round) => {
            const hasGld = roundHasGold(round);
            const hasSilv = roundHasSilver(round);
            if (hasGld && hasSilv) return isGoldCompleted(round) && isSilverCompleted(round);
            if (hasGld) return isGoldCompleted(round);
            if (hasSilv) return isSilverCompleted(round);
            return round.status === 'completed';
        };

        // --- Gold Actions ---
        const saveDraftGold = async (round) => {
            const gold = round.inputGold !== '' && round.inputGold != null ? (parseFloat(round.inputGold) || 0) : 0;
            if (gold === 0) {
                const confirmed = await showAppModal('confirm', 'ยืนยัน', 'ยอดทองเป็น 0 ยืนยันการบันทึกใช่หรือไม่?');
                if (!confirmed) return;
            }

            loadingDeliveryData.value = true;
            try {
                const { error } = await supabase.from('delivery_rounds').update({
                    gold_payment: gold
                }).eq('id', round.id);
                if (error) throw error;

                await loadDeliveryData();
                await showAppModal('alert', 'สำเร็จ', 'บันทึกยอดทองเรียบร้อยแล้ว (สถานะ: รอเงินโอน)');
            } catch (err) {
                console.error("Error saving draft gold:", err);
                await showAppModal('alert', 'ผิดพลาด', 'เกิดข้อผิดพลาด: ' + err.message);
                loadingDeliveryData.value = false;
            }
        };

        const confirmGoldReceived = async (round) => {
            const gold = round.inputGold !== '' && round.inputGold != null ? (parseFloat(round.inputGold) || 0) : (Number(round.gold_payment) || 0);

            const confirmed = await showAppModal('confirm', 'ยืนยันรับเงินโอนค่าทอง', `ยืนยันว่าสมาคมโอนเงินค่าทองเข้าบัญชีเรียบร้อยแล้วใช่หรือไม่?\n\nยอดเงินทอง: ${formatCurrency(gold)} ฿`);
            if (!confirmed) return;

            loadingDeliveryData.value = true;
            try {
                const prevStatus = round.status;
                const prevGold = round.gold_payment;
                const prevCompletedAt = round.completed_at;

                const hasSilv = roundHasSilver(round);
                const silvDone = isSilverCompleted(round);
                const newStatus = (!hasSilv || silvDone) ? 'completed' : 'gold_completed';

                const updatePayload = {
                    gold_payment: gold,
                    status: newStatus
                };
                if (newStatus === 'completed') {
                    updatePayload.completed_at = new Date().toISOString();
                }

                const { error } = await supabase.from('delivery_rounds').update(updatePayload).eq('id', round.id);
                if (error) throw error;

                pushDeliveryUndo({
                    type: 'confirm_gold',
                    title: `ยืนยันรับเงินทองรอบ ${round.round_code || round.id}`,
                    undo: async () => {
                        await supabase.from('delivery_rounds').update({
                            status: prevStatus,
                            gold_payment: prevGold,
                            completed_at: prevCompletedAt
                        }).eq('id', round.id);
                        await loadDeliveryData();
                    }
                });

                await loadDeliveryData();
                await showAppModal('alert', 'ปิดยอดทองสำเร็จ', 'ปิดยอดทองและบันทึกกำไรทองเรียบร้อยแล้ว');
            } catch (err) {
                console.error("Error confirming gold payment:", err);
                await showAppModal('alert', 'ผิดพลาด', 'เกิดข้อผิดพลาด: ' + err.message);
                loadingDeliveryData.value = false;
            }
        };

        const updateCompletedGold = async (round) => {
            const gold = round.inputGold !== '' && round.inputGold != null ? (parseFloat(round.inputGold) || 0) : (Number(round.gold_payment) || 0);

            loadingDeliveryData.value = true;
            try {
                const { error } = await supabase.from('delivery_rounds').update({
                    gold_payment: gold
                }).eq('id', round.id);
                if (error) throw error;

                await loadDeliveryData();
                await showAppModal('alert', 'สำเร็จ', 'อัปเดตยอดเงินทองเรียบร้อยแล้ว');
            } catch (err) {
                console.error("Error updating gold payment:", err);
                await showAppModal('alert', 'ผิดพลาด', 'เกิดข้อผิดพลาด: ' + err.message);
                loadingDeliveryData.value = false;
            }
        };

        const revertGoldToPending = async (round) => {
            const confirmed = await showAppModal('confirm', 'ยืนยัน', 'ต้องการเปลี่ยนสถานะยอดทองกลับไปเป็น "รอเงินโอน" ใช่หรือไม่?');
            if (!confirmed) return;

            loadingDeliveryData.value = true;
            try {
                const prevStatus = round.status;
                const prevCompletedAt = round.completed_at;

                const silvDone = isSilverCompleted(round);
                const newStatus = silvDone ? 'silver_completed' : 'pending';

                const { error } = await supabase.from('delivery_rounds').update({
                    status: newStatus,
                    completed_at: null
                }).eq('id', round.id);
                if (error) throw error;

                pushDeliveryUndo({
                    type: 'revert_gold',
                    title: `เปลี่ยนสถานะยอดทองรอบ ${round.round_code || round.id} กลับไปรอโอน`,
                    undo: async () => {
                        await supabase.from('delivery_rounds').update({
                            status: prevStatus,
                            completed_at: prevCompletedAt
                        }).eq('id', round.id);
                        await loadDeliveryData();
                    }
                });

                await loadDeliveryData();
            } catch (err) {
                console.error("Error reverting gold status:", err);
                await showAppModal('alert', 'ผิดพลาด', 'เกิดข้อผิดพลาด: ' + err.message);
                loadingDeliveryData.value = false;
            }
        };

        // --- Silver Actions ---
        const saveDraftSilver = async (round) => {
            const silver = round.inputSilver !== '' && round.inputSilver != null ? (parseFloat(round.inputSilver) || 0) : 0;
            if (silver === 0) {
                const confirmed = await showAppModal('confirm', 'ยืนยัน', 'ยอดเงินเป็น 0 ยืนยันการบันทึกใช่หรือไม่?');
                if (!confirmed) return;
            }

            loadingDeliveryData.value = true;
            try {
                const { error } = await supabase.from('delivery_rounds').update({
                    silver_payment: silver
                }).eq('id', round.id);
                if (error) throw error;

                await loadDeliveryData();
                await showAppModal('alert', 'สำเร็จ', 'บันทึกยอดเงินเรียบร้อยแล้ว (สถานะ: รอเงินโอน)');
            } catch (err) {
                console.error("Error saving draft silver:", err);
                await showAppModal('alert', 'ผิดพลาด', 'เกิดข้อผิดพลาด: ' + err.message);
                loadingDeliveryData.value = false;
            }
        };

        const confirmSilverReceived = async (round) => {
            const silver = round.inputSilver !== '' && round.inputSilver != null ? (parseFloat(round.inputSilver) || 0) : (Number(round.silver_payment) || 0);

            const confirmed = await showAppModal('confirm', 'ยืนยันรับเงินโอนค่าเงิน', `ยืนยันว่าสมาคมโอนเงินค่าเงินเข้าบัญชีเรียบร้อยแล้วใช่หรือไม่?\n\nยอดเงินเงิน: ${formatCurrency(silver)} ฿`);
            if (!confirmed) return;

            loadingDeliveryData.value = true;
            try {
                const prevStatus = round.status;
                const prevSilver = round.silver_payment;
                const prevCompletedAt = round.completed_at;

                const hasGld = roundHasGold(round);
                const gldDone = isGoldCompleted(round);
                const newStatus = (!hasGld || gldDone) ? 'completed' : 'silver_completed';

                const updatePayload = {
                    silver_payment: silver,
                    status: newStatus
                };
                if (newStatus === 'completed') {
                    updatePayload.completed_at = new Date().toISOString();
                }

                const { error } = await supabase.from('delivery_rounds').update(updatePayload).eq('id', round.id);
                if (error) throw error;

                pushDeliveryUndo({
                    type: 'confirm_silver',
                    title: `ยืนยันรับเงินค่าเงินรอบ ${round.round_code || round.id}`,
                    undo: async () => {
                        await supabase.from('delivery_rounds').update({
                            status: prevStatus,
                            silver_payment: prevSilver,
                            completed_at: prevCompletedAt
                        }).eq('id', round.id);
                        await loadDeliveryData();
                    }
                });

                await loadDeliveryData();
                await showAppModal('alert', 'ปิดยอดเงินสำเร็จ', 'ปิดยอดเงินและบันทึกกำไรเงินเรียบร้อยแล้ว');
            } catch (err) {
                console.error("Error confirming silver payment:", err);
                await showAppModal('alert', 'ผิดพลาด', 'เกิดข้อผิดพลาด: ' + err.message);
                loadingDeliveryData.value = false;
            }
        };

        const updateCompletedSilver = async (round) => {
            const silver = round.inputSilver !== '' && round.inputSilver != null ? (parseFloat(round.inputSilver) || 0) : (Number(round.silver_payment) || 0);

            loadingDeliveryData.value = true;
            try {
                const { error } = await supabase.from('delivery_rounds').update({
                    silver_payment: silver
                }).eq('id', round.id);
                if (error) throw error;

                await loadDeliveryData();
                await showAppModal('alert', 'สำเร็จ', 'อัปเดตยอดเงินเงินเรียบร้อยแล้ว');
            } catch (err) {
                console.error("Error updating silver payment:", err);
                await showAppModal('alert', 'ผิดพลาด', 'เกิดข้อผิดพลาด: ' + err.message);
                loadingDeliveryData.value = false;
            }
        };

        const revertSilverToPending = async (round) => {
            const confirmed = await showAppModal('confirm', 'ยืนยัน', 'ต้องการเปลี่ยนสถานะยอดเงินกลับไปเป็น "รอเงินโอน" ใช่หรือไม่?');
            if (!confirmed) return;

            loadingDeliveryData.value = true;
            try {
                const prevStatus = round.status;
                const prevCompletedAt = round.completed_at;

                const gldDone = isGoldCompleted(round);
                const newStatus = gldDone ? 'gold_completed' : 'pending';

                const { error } = await supabase.from('delivery_rounds').update({
                    status: newStatus,
                    completed_at: null
                }).eq('id', round.id);
                if (error) throw error;

                pushDeliveryUndo({
                    type: 'revert_silver',
                    title: `เปลี่ยนสถานะยอดเงินรอบ ${round.round_code || round.id} กลับไปรอโอน`,
                    undo: async () => {
                        await supabase.from('delivery_rounds').update({
                            status: prevStatus,
                            completed_at: prevCompletedAt
                        }).eq('id', round.id);
                        await loadDeliveryData();
                    }
                });

                await loadDeliveryData();
            } catch (err) {
                console.error("Error reverting silver status:", err);
                await showAppModal('alert', 'ผิดพลาด', 'เกิดข้อผิดพลาด: ' + err.message);
                loadingDeliveryData.value = false;
            }
        };

        // --- Combined Actions ---
        const confirmAllReceived = async (round) => {
            const gold = round.inputGold !== '' && round.inputGold != null ? (parseFloat(round.inputGold) || 0) : (Number(round.gold_payment) || 0);
            const silver = round.inputSilver !== '' && round.inputSilver != null ? (parseFloat(round.inputSilver) || 0) : (Number(round.silver_payment) || 0);
            const total = gold + silver;

            const confirmed = await showAppModal('confirm', 'ยืนยันรับเงินโอนทั้งหมด', `ยืนยันว่าสมาคมโอนเงินเข้าบัญชีครบทั้งทองและเงินเรียบร้อยแล้วใช่หรือไม่?\n\n- ยอดทอง: ${formatCurrency(gold)} ฿\n- ยอดเงิน: ${formatCurrency(silver)} ฿\n- รวมทั้งสิ้น: ${formatCurrency(total)} ฿`);
            if (!confirmed) return;

            loadingDeliveryData.value = true;
            try {
                const prevStatus = round.status;
                const prevGold = round.gold_payment;
                const prevSilver = round.silver_payment;
                const prevCompletedAt = round.completed_at;

                const { error } = await supabase.from('delivery_rounds').update({
                    gold_payment: gold,
                    silver_payment: silver,
                    status: 'completed',
                    completed_at: new Date().toISOString()
                }).eq('id', round.id);
                if (error) throw error;

                pushDeliveryUndo({
                    type: 'confirm_all',
                    title: `ยืนยันรับเงินครบทั้งทองและเงินรอบ ${round.round_code || round.id}`,
                    undo: async () => {
                        await supabase.from('delivery_rounds').update({
                            gold_payment: prevGold,
                            silver_payment: prevSilver,
                            status: prevStatus,
                            completed_at: prevCompletedAt
                        }).eq('id', round.id);
                        await loadDeliveryData();
                    }
                });

                await loadDeliveryData();
                await showAppModal('alert', 'ปิดยอดสำเร็จ', 'ปิดยอดครบทั้งทองและเงินเรียบร้อยแล้ว');
            } catch (err) {
                console.error("Error confirming all payments:", err);
                await showAppModal('alert', 'ผิดพลาด', 'เกิดข้อผิดพลาด: ' + err.message);
                loadingDeliveryData.value = false;
            }
        };

        const saveDraftPayment = async (round) => {
            await saveDraftGold(round);
            if (roundHasSilver(round)) {
                await saveDraftSilver(round);
            }
        };

        const confirmPaymentReceived = async (round) => {
            return confirmAllReceived(round);
        };

        const updateCompletedPayment = async (round) => {
            await updateCompletedGold(round);
            if (roundHasSilver(round)) {
                await updateCompletedSilver(round);
            }
        };

        const revertPaymentToPending = async (round) => {
            const confirmed = await showAppModal('confirm', 'ยืนยัน', 'ต้องการเปลี่ยนสถานะกลับไปเป็น "รอเงินโอน" ทั้งหมดใช่หรือไม่?');
            if (!confirmed) return;

            loadingDeliveryData.value = true;
            try {
                const prevStatus = round.status;
                const prevCompletedAt = round.completed_at;

                const { error } = await supabase.from('delivery_rounds').update({
                    status: 'pending',
                    completed_at: null
                }).eq('id', round.id);
                if (error) throw error;

                pushDeliveryUndo({
                    type: 'revert_payment',
                    title: `เปลี่ยนสถานะรอบ ${round.round_code || round.id} กลับไปรอเงินโอน`,
                    undo: async () => {
                        await supabase.from('delivery_rounds').update({
                            status: prevStatus,
                            completed_at: prevCompletedAt
                        }).eq('id', round.id);
                        await loadDeliveryData();
                    }
                });

                await loadDeliveryData();
            } catch (err) {
                console.error("Error reverting payment status:", err);
                await showAppModal('alert', 'ผิดพลาด', 'เกิดข้อผิดพลาด: ' + err.message);
                loadingDeliveryData.value = false;
            }
        };

        const savePayment = async (roundId, goldAmount, silverAmount) => {
            return confirmAllReceived({ id: roundId, inputGold: goldAmount, inputSilver: silverAmount });
        };

        const deleteDeliveryRound = async (roundId) => {
            const confirmed = await showAppModal('confirm', 'คำเตือน', 'การลบรอบนี้จะคืนก้อนหลอมทั้งหมดกลับไปเป็นสถานะ "รอส่ง"\nคุณแน่ใจหรือไม่?');
            if (!confirmed) return;
            loadingDeliveryData.value = true;
            try {
                const { data: roundData } = await supabase.from('delivery_rounds').select('*').eq('id', roundId).single();
                const { data: linkedIngots } = await supabase.from('delivery_ingots').select('*, transactions(id)').eq('round_id', roundId);
                const linkedIngotIds = (linkedIngots || []).map(i => i.id);

                // CRITICAL: Detach all linked ingots first so PostgreSQL CASCADE doesn't delete the ingots!
                if (linkedIngotIds.length > 0) {
                    const { error: detachError } = await supabase
                        .from('delivery_ingots')
                        .update({ round_id: null })
                        .in('id', linkedIngotIds);
                    if (detachError) throw detachError;
                }

                const { error } = await supabase.from('delivery_rounds').delete().eq('id', roundId);
                if (error) throw error;

                if (roundData) {
                    pushDeliveryUndo({
                        type: 'delete_round',
                        title: `ลบรอบส่ง ${roundData.round_code || roundId}`,
                        undo: async () => {
                            await supabase.from('delivery_rounds').insert([roundData]);
                            if (linkedIngots && linkedIngots.length > 0) {
                                for (const ing of linkedIngots) {
                                    const { data: existing } = await supabase.from('delivery_ingots').select('id').eq('id', ing.id).maybeSingle();
                                    if (!existing) {
                                        const { transactions: txList, ...ingotFields } = ing;
                                        await supabase.from('delivery_ingots').insert([{ ...ingotFields, round_id: roundId }]);
                                        if (txList && txList.length > 0) {
                                            const txIds = txList.map(t => t.id);
                                            await supabase.from('transactions').update({ ingot_id: ing.id }).in('id', txIds);
                                        }
                                    } else {
                                        await supabase.from('delivery_ingots').update({ round_id: roundId }).eq('id', ing.id);
                                    }
                                }
                            }
                            await loadDeliveryData();
                        }
                    });
                }

                await loadDeliveryData();
            } catch (err) {
                console.error("Error deleting round:", err);
                loadingDeliveryData.value = false;
            }
        };

        const returnIngotToPending = async (ingotId) => {
            const confirmed = await showAppModal('confirm', 'ยืนยัน', 'ต้องการคืนก้อนหลอมนี้ไปยังรายการก้อนรอส่งสมาคมใช่หรือไม่?');
            if (!confirmed) return;
            loadingDeliveryData.value = true;
            try {
                const targetIngot = ingots.value.find(i => i.id === ingotId);
                const prevRoundId = targetIngot ? targetIngot.round_id : null;

                const { error } = await supabase
                    .from('delivery_ingots')
                    .update({ round_id: null })
                    .eq('id', ingotId);
                if (error) throw error;

                if (prevRoundId) {
                    pushDeliveryUndo({
                        type: 'return_ingot',
                        title: `คืนก้อน ${targetIngot?.ingot_code || ingotId} ไปยังรายการรอส่ง`,
                        undo: async () => {
                            await supabase.from('delivery_ingots').update({ round_id: prevRoundId }).eq('id', ingotId);
                            await loadDeliveryData();
                        }
                    });
                }

                await loadDeliveryData();
            } catch (err) {
                console.error("Error returning ingot to pending:", err);
                await showAppModal('alert', 'ผิดพลาด', 'เกิดข้อผิดพลาด: ' + err.message);
                loadingDeliveryData.value = false;
            }
        };

        const allPremiumType = computed({
            get() {
                if (!premiums.value || premiums.value.length === 0) return 'fixed';
                return premiums.value.every(p => p.premium_type === 'percent') ? 'percent' : 'fixed';
            },
            set(val) {
                premiums.value.forEach(p => {
                    p.premium_type = val;
                });
            }
        });

        const setAllPremiumTypes = (type) => {
            allPremiumType.value = type;
        };

        // --- Pre-melt Calculator Feature ---
        const preMeltItems = ref([{ id: Date.now(), type: 'gold', weight: null, percent: null }]);

        const addPreMeltItem = () => {
            preMeltItems.value.push({ id: Date.now() + Math.random(), type: 'gold', weight: null, percent: null });
        };

        const removePreMeltItem = (id) => {
            if (preMeltItems.value.length > 1) {
                preMeltItems.value = preMeltItems.value.filter(i => i.id !== id);
            }
        };

        const calculatePreMeltAppraisal = (totalWeight, avgPercent, isGold) => {
            if (totalWeight <= 0) return 0;
            const gp = Math.floor(goldPrice.value || 0);
            const sp = Math.floor(manualSilverPrice.value || 0);

            if (isGold) {
                let base = gp;
                let premium = 0;
                let activePremium = premiums.value.find(pr => Math.floor(avgPercent) >= pr.range_min && Math.floor(avgPercent) <= pr.range_max);
                const meetsWeightReq = totalWeight >= 5 || isOldCustomer.value;
                if (activePremium && meetsWeightReq) {
                    if (activePremium.premium_type === 'percent') {
                        premium = Math.floor(base * (Number(activePremium.premium_percent) / 100));
                    } else {
                        premium = Number(activePremium.premium_amount);
                    }
                }
                const perGram = floor2((base + premium) * 0.0656);
                const withPurity = floor2(perGram * (avgPercent / 100));
                return floor2(withPurity * totalWeight);
            } else {
                const multiplier = useSilverDeduction.value ? (100 - (Number(silverDeduction.value) || 0)) / 100 : 1;
                const spDeducted = Math.floor(sp * multiplier);

                const perGram = Math.floor(spDeducted / 1000);
                const withPercent = Math.floor(perGram * (avgPercent / 100));
                return Math.floor(withPercent * totalWeight);
            }
        };

        const preMeltGoldSummary = computed(() => {
            const items = preMeltItems.value.filter(i => i.type === 'gold');
            let sumW = 0, sumWP = 0;
            items.forEach(i => {
                const w = Number(i.weight) || 0;
                const p = Number(i.percent) || 0;
                sumW += w;
                sumWP += (w * p);
            });
            const avgP = sumW > 0 ? (sumWP / sumW) : 0;
            const flooredAvgP = Math.floor(avgP);
            return {
                weight: sumW,
                avgPercent: flooredAvgP,
                price: calculatePreMeltAppraisal(sumW, flooredAvgP, true)
            };
        });

        const preMeltSilverSummary = computed(() => {
            const items = preMeltItems.value.filter(i => i.type === 'silver');
            let sumW = 0, sumWP = 0;
            items.forEach(i => {
                const w = Number(i.weight) || 0;
                const p = Number(i.percent) || 0;
                sumW += w;
                sumWP += (w * p);
            });
            const avgP = sumW > 0 ? (sumWP / sumW) : 0;
            const flooredAvgP = Math.floor(avgP);
            return {
                weight: sumW,
                avgPercent: flooredAvgP,
                price: calculatePreMeltAppraisal(sumW, flooredAvgP, false)
            };
        });


        // --- TV Preview Feature ---
        const showTVModal = ref(false);
        const tvOrientation = ref('landscape');
        const isTVMouseIdle = ref(false);
        let tvIdleTimer = null;

        const toggleTVOrientation = () => {
            tvOrientation.value = tvOrientation.value === 'landscape' ? 'portrait' : 'landscape';
            handleTVMouseMove();
        };

        const handleTVMouseMove = () => {
            isTVMouseIdle.value = false;
            if (tvIdleTimer) clearTimeout(tvIdleTimer);
            tvIdleTimer = setTimeout(() => {
                isTVMouseIdle.value = true;
            }, 3000);
        };

        const openTVMode = async () => {
            tvOrientation.value = 'portrait';
            showTVModal.value = true;
            handleTVMouseMove(); // Start idle timer immediately
            try {
                if (document.documentElement.requestFullscreen) {
                    await document.documentElement.requestFullscreen();
                }
            } catch (e) {
                console.error("Fullscreen API not supported", e);
            }
        };

        const closeTVMode = async () => {
            showTVModal.value = false;
            try {
                if (document.fullscreenElement && document.exitFullscreen) {
                    await document.exitFullscreen();
                }
            } catch (e) {
                console.error("Exit fullscreen failed", e);
            }
        };

        return {
            expenseRequests,
            expenseFilterMode,
            expenseReason,
            expenseBreakdownForm,
            expenseAmount,
            loadingExpenseRequests,
            submittingExpense,
            showExpenseRequestModal,
            showApproveExpenseModal,
            selectedExpense,
            expenseApproveForm,
            expenseApproveTotal,
            savingExpenseApprove,
            submitExpenseRequest,
            openExpenseApproveModal,
            confirmExpenseApproval,
            rejectExpenseRequest,
            fetchExpenseRequests,
            showTVModal,
            openTVMode,
            closeTVMode,
            tvOrientation,
            toggleTVOrientation,
            isTVMouseIdle,
            handleTVMouseMove,
            preMeltItems,
            addPreMeltItem,
            removePreMeltItem,
            preMeltGoldSummary,
            preMeltSilverSummary,
            currentTab,
            attendanceData,
            attendanceLoading,
            submittingAttendance,
            todayAttendance,
            loadingAttendanceList,
            attendanceFilterMode,
            attendanceStartDate,
            attendanceEndDate,
            attendanceSearchQuery,
            filteredAttendanceList,
            attendanceStats,
            attendanceSummaryMonth,
            attendanceSummary,
            loadingAttendanceSummary,
            lateDeductionRate,
            telegramBotToken,
            telegramChatId,
            merchantEmailMappings,
            newMerchantMapping,
            mappingNameSuggestions,
            selectMappingName,
            addMerchantMapping,
            removeMerchantMapping,
            saveMerchantMappings,
            testingTelegram,
            detectingTelegramChat,
            saveTelegramSettings,
            detectTelegramChatId,
            testTelegramNotify,

            loadAttendanceSummary,
            resetAttendanceData,
            readCardForAttendance,
            loadTodayAttendance,
            deleteAttendance,
            submitCheckIn,
            submitCheckOut,
            saveAttendanceSettings,
            showTopUpModal,
            savingTopUp,
            topUpForm,
            topUpTotal,
            openTopUpModal,
            confirmTopUp,
            showWithdrawModal,
            savingWithdraw,
            withdrawForm,
            withdrawTotal,
            openWithdrawModal,
            confirmWithdraw,
            user,
            isLoggedIn,
            isAdmin,
            isMerchant,
            isEmployee,
            jkRealtimeGoldBuy,
            jkRealtimeGoldSell,
            jkRealtimeGoldTime,
            jkPriceFlashBuy,
            jkPriceFlashSell,
            showLockModal,
            showTargetModal,
            openTargetModal,
            adjustTargetWeight,
            lockModalData,
            merchantLocks,
            groupedMerchantActiveLocks,
            groupedMerchantHistoryLocks,
            merchantActiveLocks,
            merchantHistoryLocks,
            allLocks,
            showActiveLockSuggestions,
            activeLockFilter,
            showHistoryLockSuggestions,
            historyLockFilter,
            adminLockStartFilter,
            adminLockEndFilter,
            merchantLockStartFilter,
            merchantLockEndFilter,

            activeAdminLocks,
            groupedActiveAdminLocks,
            expandedLockGroups,
            toggleExpandLockGroup,
            isLockGroupSelected,
            isLockGroupIndeterminate,
            toggleLockGroupSelection,
            updateGroupLockStatus,
            deleteGroupLocks,
            historyAdminLocks,
            uniqueLockMerchants,
            activeLockSuggestions,
            historyLockSuggestions,
            selectActiveLockFilter,
            selectHistoryLockFilter,
            totalMerchantLockAmount,
            merchantTargets,
            allTargets,
            targetForm,
            saveTarget,
            cancelTarget,
            loadTargets,
            totalAdminLockAmount,
            totalMerchantLockWeight,
            averageMerchantLockPrice,
            totalAdminLockWeight,
            averageAdminLockPrice,
            selectedMerchantLocks,
            selectedAdminLocks,
            selectAllMerchantLocks,
            selectAllAdminLocks,
            openLockModal,
            showSplitLockModal,
            splitLockData,
            openSplitLockModal,
            confirmSplitLock,
            adjustLockWeight,
            confirmLockPrice,
            triggerJkGoldBill,
            loadLocks,
            deleteLock,
            updateLockStatus,
            createBillFromLocks,
            lockedBillPrice,
            currentBillLocks,
            cancelLockBill,
            LOCK_SCHEDULE_DAYS,
            merchantLockSchedule,
            lockScheduleLoaded,
            isMerchantLockOpen,
            isLockScheduleOvernight,
            merchantLockScheduleSummary,
            toggleLockScheduleDay,
            setLockScheduleDayPreset,
            saveMerchantLockSchedule,
            loadMerchantLockSchedule,
            customerPendingLocks,
            customerPendingLockSummary,
            goToCustomerPendingLocks,
            showAuth,
            readCardLoading,
            readIdCard,
            isCardExpired,
            formatThaiDate,
            authForm,
            authError,
            authLoading,
            mobileMenuOpen,
            login,
            logout,

            goldPriceAsk,
            goldPriceBid,
            goldPrice,
            goldOrnBuy,
            goldOrnSell,
            goldPriceMeta,

            silverPriceSell,
            silverPriceBuy,
            silverPriceSpot,
            silverPriceExchange,
            silverPrice,

            showCameraModal,
            openCamera,
            closeCamera,
            takeSnapshot,

            customerSearchQuery,
            customerSearchResults,
            adminCustomerSearchResults,
            customerSearchAttempted,
            premiumCustomersList,
            hasVIP,
            hasVVIP,
            hasNetwork,
            hasNetworkVIP,
            hasNetworkVVIP,
            searchOldCustomers,
            addCustomerTier,
            removeCustomerTier,
            loadPremiumCustomers,

            priceTrendGold,
            priceTrendSilver,
            appModal,
            showAppModal,
            resolveModal,
            silverDeduction,
            useSilverDeduction,
            silverPremiumAmountVip,
            silverPremiumAmountVvip,
            silverPremiumAmountNetwork,
            silverPremiumAmountNetworkVip,
            silverPremiumAmountNetworkVvip,
            networkGoldPremiumAmount_25_49,
            networkGoldPremiumPercent_25_49,
            networkGoldPremiumAmount_50_100,
            networkGoldPremiumPercent_50_100,
            networkVipGoldPremiumAmount_25_49,
            networkVipGoldPremiumPercent_25_49,
            networkVipGoldPremiumAmount_50_100,
            networkVipGoldPremiumPercent_50_100,
            networkVvipGoldPremiumAmount_25_49,
            networkVvipGoldPremiumPercent_25_49,
            networkVvipGoldPremiumAmount_50_100,
            networkVvipGoldPremiumPercent_50_100,
            manualSilverPrice,
            useManualSilverPrice,
            isSilverPriceSetToday,
            saveSilverSettings,

            premiums,
            allPremiumType,
            setAllPremiumTypes,
            loadingPremiums,
            savePremiums,
            autoSaveSettings,
            saving,

            transactions,
            groupedTransactions,
            toggleGroupSelection,
            loadingTransactions,
            transactionsTotal,
            totalWeight,
            drawerBalance,
            drawerTotal,
            savingDrawer,
            drawerLogs,
            loadingDrawerLogs,
            showDrawerLogsModal,
            openDrawerLogsModal,
            refundDrawerLog,
            getDrawerTotalFromObj,
            getDrawerDiff,
            getDrawerBreakdown,
            saveDrawerBalance,
            isPrintReady,
            uploadToBucket,
            formatCurrency,
            formatThaiDateTime,
            filter,
            toggleGoldCategory,
            isFilterActive,
            deleteTransaction,
            deleteGroup,
            viewBillCashDetails,
            editTransaction,
            editTrxModal,
            calculateEditTrxNetPrice,
            onEditCustomerName,
            onEditTrxNetPrice,
            onEditBasePrice,
            saveEditTransaction,
            checkIsMerchant,
            isItemOrBillMerchant,
            reprintGroup,
            reprintLatestReceipt,
            loadTransactions,
            deleteSelected,
            exportCSV,
            selectedTransactions,
            selectedHistoryStats,
            isAllSelected,
            togglePurity,
            setDatePreset,
            toggleSelectAll,

            calcForm,
            resetForm,
            isFormValid,
            isBaseValid,
            isMerchantCustomer,
            isPercentValid,
            onPercentKeydown,
            isWeightValid,
            currentAssetPrice,
            calculatedResult,
            isPhoneValid,
            isIdCardValid,
            formatPricePerGram,
            fetchCustomerByField,
            showCustomerSearch,
            customerSearchResults,
            selectCustomer,

            billItems,
            addToBill,
            removeBillItem,
            billTotal,
            transferAmount,
            cashAmountToPay,
            saveAndPrint,
            openDrawer,

            formatDate,
            getTypeName,
            lastSignature,
            clearSignature,
            productPhoto,
            handlePhotoChange,
            removePhoto,
            viewingPhoto,
            deleteTransactionAssets,
            showSignatureModal,
            modalHasSignature,
            openSignatureModal,
            closeSignatureModal,
            clearModalSignature,
            saveModalSignature,

            groupedUnsent,
            pendingIngots,
            meltingIngots,
            completedIngots,
            selectedCompletedIngotIds,
            selectedCompletedIngotsStats,
            toggleSelectAllCompletedIngots,

            ingotViewTab,
            storedSilverIngots,
            selectedStoredIngotIds,
            totalStoredSilverWeight,
            totalStoredSilverCost,
            avgStoredSilverPercent,
            avgStoredSilverBasePrice,
            selectedStoredIngotsStats,
            toggleSelectAllStoredIngots,
            moveToStorage,
            moveToDelivery,
            deliverSelectedStoredSilver,

            selectedHistoryIngotIds,
            selectedHistoryIngotsStats,
            completeMelting,
            deliveryRoundsHistory,
            historyViewTab,
            normalDeliveryRounds,
            otherDeliveryRounds,
            loadingDeliveryData,
            stockDateFilterMode,
            stockStartDate,
            stockEndDate,
            historyDateFilterMode,
            historyStartDate,
            historyEndDate,
            historyStatusFilter,
            historyGoldProfit,
            historySilverProfit,
            historyTotalProfit,
            selectedTransactionIds,
            selectedStats,
            loadDeliveryData,
            toggleSelectAllCategory,
            unsentCategorySearch,
            getFilteredCategoryItems,
            quickTickCategorySearch,
            getCategorySelectAllLabel,
            createIngot,
            markAsShowcase,
            markAsOther,
            removeFromShowcase,
            markAsSoldFromShowcase,
            deleteIngot,
            revertIngotToMelting,
            createDeliveryRound,
            savePayment,
            saveDraftPayment,
            confirmPaymentReceived,
            updateCompletedPayment,
            revertPaymentToPending,
            getRoundCurrentGold,
            getRoundCurrentSilver,
            roundHasGold,
            roundHasSilver,
            isGoldCompleted,
            isSilverCompleted,
            isRoundFullyCompleted,
            saveDraftGold,
            confirmGoldReceived,
            updateCompletedGold,
            revertGoldToPending,
            saveDraftSilver,
            confirmSilverReceived,
            updateCompletedSilver,
            revertSilverToPending,
            confirmAllReceived,
            deleteDeliveryRound,
            returnIngotToPending,
            deliveryUndoStack,
            activeUndoToast,
            showUndoHistoryMenu,
            executeDeliveryUndo,
            dismissUndoToast,
            deliveryRefreshToast,
            manualRefreshDeliveryData,
            handleTabClick,
            isSilverIngot,
            isGoldIngot,

            extraProfits,
            newExtraProfit,
            loadExtraProfits,
            addExtraProfit,
            deleteExtraProfit,
            extraProfitDateFilterMode,
            extraProfitStartDate,
            extraProfitEndDate,
            priceEditStatus,
            currentPriceEditRequestId,
            adminPendingRequests,
            requestPriceEdit,
            approvePriceEdit,
            rejectPriceEdit,
            viewLockBill
        };
    }
}).mount('#app');
