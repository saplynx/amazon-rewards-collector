// Background service worker for Amazon Rewards Coupon Collector

const REWARDS_LINK = "https://www.amazon.in/h/rewards";
const AFFILIATE_LINK = "https://amzn.to/46zyQIR";
const TARGET_WIDTH = 393;
const TARGET_HEIGHT = 852;
const MOBILE_USER_AGENT = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
const DEFAULT_APP_STATE = {
    status: 'idle',
    phase: 'idle',
    message: 'Click Start to collect all available rewards',
    current: 0,
    total: 0,
    sessionCollected: 0,
    discoveredTotal: 0,
    startedAt: null,
    updatedAt: null
};

// Active debugging tabs and run state
const attachedTabs = new Set();
let activeRewardTabId = null;
let currentSafetyTimer = null;
let maxDurationTimer = null;
let latestSessionCount = 0;
let currentRunStartTime = null;
let stopRequestedByUser = false;
let stateWriteQueue = Promise.resolve();

/**
 * Sliding watchdog timer: resets whenever progress is made, triggering only on 45s of inactivity
 */
function resetWatchdogTimer(tabId) {
    if (currentSafetyTimer) {
        clearTimeout(currentSafetyTimer);
    }
    currentSafetyTimer = setTimeout(async () => {
        console.warn('Watchdog timeout: no progress received for 45s. Concluding collection.');
        await handleCollectionFinished(latestSessionCount, tabId || activeRewardTabId, false);
    }, 45000);
}

/**
 * Clear all safety and ceiling timers
 */
function clearAllTimers() {
    if (currentSafetyTimer) {
        clearTimeout(currentSafetyTimer);
        currentSafetyTimer = null;
    }
    if (maxDurationTimer) {
        clearTimeout(maxDurationTimer);
        maxDurationTimer = null;
    }
}

/**
 * Serialized state updater to prevent concurrent storage read-modify-write races
 */
function setAppState(updates) {
    stateWriteQueue = stateWriteQueue.then(async () => {
        try {
            const stored = await chrome.storage.local.get(['appState']);
            const current = { ...DEFAULT_APP_STATE, ...(stored.appState || {}) };
            const appState = {
                ...current,
                ...updates,
                updatedAt: Date.now()
            };
            await chrome.storage.local.set({ appState });
        } catch (e) {
            console.warn('Failed to update appState:', e);
        }
    });
    return stateWriteQueue;
}

/**
 * Clean up any stale running state when worker starts or wakes up
 */
(async function cleanupStaleState() {
    try {
        const stored = await chrome.storage.local.get(['appState']);
        if (stored.appState && stored.appState.status === 'running') {
            const elapsed = Date.now() - (stored.appState.updatedAt || 0);
            if (elapsed > 60000) {
                console.log('Resetting stale running state from previous session.');
                await setAppState({
                    status: 'idle',
                    phase: 'idle',
                    message: 'Ready to collect available rewards',
                    current: 0,
                    total: 0,
                    sessionCollected: 0,
                    discoveredTotal: 0,
                    startedAt: null
                });
            }
        }
    } catch (e) {}
})();

/**
 * Ensure the summary page is open (by default in background so user watches Amazon tab)
 */
async function ensureSummaryTab(focus = false) {
    const summaryUrl = chrome.runtime.getURL('summary.html');
    try {
        const tabs = await chrome.tabs.query({ url: summaryUrl });
        if (tabs && tabs.length > 0) {
            if (focus) {
                await chrome.tabs.update(tabs[0].id, { active: true });
                if (tabs[0].windowId) {
                    await chrome.windows.update(tabs[0].windowId, { focused: true });
                }
            }
            return tabs[0];
        }
        return await chrome.tabs.create({ url: summaryUrl, active: focus });
    } catch (err) {
        console.error('Error opening summary tab:', err);
        return null;
    }
}

/**
 * Open or focus the Amazon Rewards tab cleanly
 */
async function openOrFocusRewardsTab() {
    try {
        const existingTabs = await chrome.tabs.query({ url: "*://*.amazon.in/h/rewards*" });
        if (existingTabs && existingTabs.length > 0) {
            const tab = existingTabs[0];
            await chrome.tabs.update(tab.id, { active: true });
            if (tab.windowId) {
                await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
            }
            return tab;
        }
        return await chrome.tabs.create({ url: REWARDS_LINK, active: true });
    } catch (err) {
        console.error('Error opening rewards tab:', err);
        return null;
    }
}

/**
 * Attach Chrome debugger and apply mobile device emulation (393 x 852)
 */
async function emulateMobileView(tabId) {
    const debuggee = { tabId };

    if (!attachedTabs.has(tabId)) {
        try {
            await chrome.debugger.attach(debuggee, "1.3");
            attachedTabs.add(tabId);
        } catch (err) {
            if (!err.message?.includes('already attached')) {
                console.warn('Could not attach debugger:', err);
                return;
            }
            attachedTabs.add(tabId);
        }
    }

    // Set mobile viewport resolution (393 x 852)
    try {
        await chrome.debugger.sendCommand(debuggee, "Emulation.setDeviceMetricsOverride", {
            width: TARGET_WIDTH,
            height: TARGET_HEIGHT,
            deviceScaleFactor: 3,
            mobile: true,
            screenOrientation: {
                type: "portraitPrimary",
                angle: 0
            }
        });
    } catch (e) {
        console.warn('Emulation.setDeviceMetricsOverride warning:', e);
    }

    // Enable touch events
    try {
        await chrome.debugger.sendCommand(debuggee, "Emulation.setTouchEmulationEnabled", {
            enabled: true,
            maxTouchPoints: 5
        });
    } catch (e) {
        console.warn('Emulation.setTouchEmulationEnabled warning:', e);
    }

    // Override User Agent to Mobile Safari/iPhone
    try {
        await chrome.debugger.sendCommand(debuggee, "Network.enable");
    } catch (e) {}

    try {
        await chrome.debugger.sendCommand(debuggee, "Emulation.setUserAgentOverride", {
            userAgent: MOBILE_USER_AGENT,
            platform: "iPhone"
        });
    } catch (e) {
        console.warn('Emulation.setUserAgentOverride warning:', e);
    }
}

/**
 * Robust reload that waits for status to transition to loading and then complete
 */
function reloadTabAndWait(tabId, timeoutMs = 20000) {
    return new Promise((resolve) => {
        let hasStartedLoading = false;
        let isDone = false;

        const timer = setTimeout(() => {
            if (!isDone) {
                isDone = true;
                chrome.tabs.onUpdated.removeListener(listener);
                resolve();
            }
        }, timeoutMs);

        function listener(updatedTabId, changeInfo) {
            if (updatedTabId === tabId) {
                if (changeInfo.status === 'loading') {
                    hasStartedLoading = true;
                }
                if (hasStartedLoading && changeInfo.status === 'complete') {
                    if (!isDone) {
                        isDone = true;
                        chrome.tabs.onUpdated.removeListener(listener);
                        clearTimeout(timer);
                        resolve();
                    }
                }
            }
        }

        chrome.tabs.onUpdated.addListener(listener);
        chrome.tabs.reload(tabId).catch(() => {
            if (!isDone) {
                isDone = true;
                chrome.tabs.onUpdated.removeListener(listener);
                clearTimeout(timer);
                resolve();
            }
        });
    });
}

/**
 * Wait for a tab to finish loading
 */
function waitForTabComplete(tabId, timeoutMs = 15000) {
    return new Promise((resolve) => {
        let isDone = false;
        const timer = setTimeout(() => {
            if (!isDone) {
                isDone = true;
                chrome.tabs.onUpdated.removeListener(listener);
                resolve();
            }
        }, timeoutMs);

        function listener(updatedTabId, changeInfo, tab) {
            if (updatedTabId === tabId && changeInfo.status === 'complete') {
                if (!isDone) {
                    isDone = true;
                    chrome.tabs.onUpdated.removeListener(listener);
                    clearTimeout(timer);
                    resolve(tab);
                }
            }
        }

        chrome.tabs.onUpdated.addListener(listener);

        chrome.tabs.get(tabId).then(tab => {
            if (tab && tab.status === 'complete') {
                if (!isDone) {
                    isDone = true;
                    chrome.tabs.onUpdated.removeListener(listener);
                    clearTimeout(timer);
                    resolve(tab);
                }
            }
        }).catch(() => {});
    });
}

/**
 * Wait for a tab to reach target page, with early login redirect detection
 */
function waitForTabUrlAndComplete(tabId, urlSubstr, timeoutMs = 15000) {
    return new Promise((resolve, reject) => {
        let isDone = false;
        const timer = setTimeout(() => {
            if (isDone) return;
            isDone = true;
            chrome.tabs.onUpdated.removeListener(listener);
            resolve();
        }, timeoutMs);

        function checkTab(tab) {
            if (!tab || isDone) return;
            if (tab.url && (tab.url.includes('/signin') || tab.url.includes('/ap/signin') || tab.url.includes('openid.assoc_handle'))) {
                isDone = true;
                chrome.tabs.onUpdated.removeListener(listener);
                clearTimeout(timer);
                reject(new Error('LOGIN_REQUIRED'));
                return;
            }

            if (tab.url && tab.url.includes(urlSubstr) && tab.status === 'complete') {
                isDone = true;
                chrome.tabs.onUpdated.removeListener(listener);
                clearTimeout(timer);
                resolve(tab);
            }
        }

        function listener(updatedTabId, changeInfo, tab) {
            if (updatedTabId === tabId) {
                checkTab(tab);
            }
        }

        chrome.tabs.onUpdated.addListener(listener);

        chrome.tabs.get(tabId).then(tab => {
            checkTab(tab);
        }).catch(() => {});
    });
}

/**
 * Detach Chrome debugger from a tab if currently attached
 */
async function detachDebuggerForTab(tabId) {
    if (tabId && attachedTabs.has(tabId)) {
        attachedTabs.delete(tabId);
        await chrome.debugger.detach({ tabId }).catch(() => {});
    }
}

/**
 * Stop any ongoing collection immediately without closing user tabs
 */
async function stopMobileRewardFlow(reasonMessage = null) {
    stopRequestedByUser = true;
    clearAllTimers();

    const targetTabId = activeRewardTabId;
    if (targetTabId) {
        try {
            await chrome.tabs.sendMessage(targetTabId, { action: 'stopCollection' });
        } catch (e) {}

        await detachDebuggerForTab(targetTabId);
        activeRewardTabId = null;
    }

    for (const tabId of Array.from(attachedTabs)) {
        await detachDebuggerForTab(tabId);
    }

    const message = reasonMessage || (latestSessionCount > 0
        ? `Collection stopped (${latestSessionCount} collected).`
        : 'Collection stopped.');

    await setAppState({
        status: 'stopped',
        phase: 'stopped',
        message,
        current: latestSessionCount,
        total: latestSessionCount,
        sessionCollected: latestSessionCount
    });

    return { success: true };
}

/**
 * Record session completion or partial stopped session in persistent storage history
 */
async function recordSessionStats(collectedCount, statusLabel) {
    const stored = await chrome.storage.local.get(['totalCouponsCollected', 'collectionHistory']);
    const totalCoupons = (stored.totalCouponsCollected || 0) + collectedCount;
    const history = Array.isArray(stored.collectionHistory) ? stored.collectionHistory : [];

    const now = new Date();
    const durationSec = currentRunStartTime
        ? Number(((Date.now() - currentRunStartTime) / 1000).toFixed(1))
        : null;

    history.unshift({
        date: now.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }),
        isoDate: now.toISOString(),
        collectedInSession: collectedCount,
        totalToDate: totalCoupons,
        status: statusLabel,
        durationSec
    });

    if (history.length > 50) {
        history.pop();
    }

    await chrome.storage.local.set({
        lastSessionCount: collectedCount,
        totalCouponsCollected: totalCoupons,
        lastCollectionTime: now.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }),
        collectionHistory: history
    });
}

/**
 * Main execution flow:
 * 1. Brings/opens rewards page as active tab so user sees all manual scrolling and gestures
 * 2. Opens summary page in background for live state recording
 * 3. Applies mobile device emulation (if debugger available)
 * 4. Runs coupon collection with full visibility
 * 5. Detaches debugger cleanly without closing user tab
 */
async function startMobileRewardFlow() {
    // If a previous run is actively in progress within 60s, stop it first cleanly
    try {
        const stored = await chrome.storage.local.get(['appState']);
        if (stored.appState && stored.appState.status === 'running') {
            const elapsed = Date.now() - (stored.appState.updatedAt || 0);
            if (elapsed < 60000) {
                console.log('Collection already in progress, aborting previous run and restarting cleanly.');
                await stopMobileRewardFlow('Restarting collection...');
            }
        }
    } catch (e) {}

    stopRequestedByUser = false;
    latestSessionCount = 0;
    currentRunStartTime = Date.now();
    clearAllTimers();

    // Step 1: Open summary page in background tab so progress is persisted
    await ensureSummaryTab(false);

    // Initialize state
    await setAppState({
        status: 'running',
        phase: 'opening',
        message: 'Opening Amazon Rewards...',
        current: 0,
        total: 0,
        sessionCollected: 0,
        discoveredTotal: 0,
        startedAt: currentRunStartTime
    });

    let rewardsTab = null;

    try {
        // Step 2: Open rewards page or reuse existing open rewards tab
        const existingTabs = await chrome.tabs.query({ url: "*://*.amazon.in/h/rewards*" });
        if (existingTabs && existingTabs.length > 0) {
            rewardsTab = existingTabs[0];
            activeRewardTabId = rewardsTab.id;
            await chrome.tabs.update(rewardsTab.id, { active: true }).catch(() => {});
            if (rewardsTab.status !== 'complete') {
                await waitForTabComplete(rewardsTab.id, 10000);
            }
        } else {
            rewardsTab = await chrome.tabs.create({ url: REWARDS_LINK, active: true });
            activeRewardTabId = rewardsTab.id;
            await waitForTabUrlAndComplete(rewardsTab.id, 'amazon.in/h/rewards', 15000);
        }

        if (stopRequestedByUser) {
            return { success: false, error: 'Stopped by user' };
        }

        // Step 3: Emulate mobile device (if debugger supported)
        try {
            await setAppState({
                phase: 'emulating',
                message: 'Preparing mobile rewards view...'
            });
            await emulateMobileView(rewardsTab.id);

            // If debugger successfully attached, refresh to fetch mobile layout
            if (attachedTabs.has(rewardsTab.id) && !stopRequestedByUser) {
                await setAppState({
                    phase: 'waiting_page',
                    message: 'Reloading rewards in mobile view...'
                });
                await reloadTabAndWait(rewardsTab.id, 20000);
                await new Promise(r => setTimeout(r, 800));
            }
        } catch (emuErr) {
            console.warn('Mobile emulation failed, continuing with standard layout:', emuErr);
        }

        if (stopRequestedByUser) {
            return { success: false, error: 'Stopped by user' };
        }

        // Ensure rewards tab is focused and active for user to watch
        if (rewardsTab && rewardsTab.id) {
            await chrome.tabs.update(rewardsTab.id, { active: true }).catch(() => {});
        }

        // Step 4: Start coupon collection
        await setAppState({
            phase: 'waiting_page',
            message: 'Initializing collector...',
            current: 0,
            total: 0,
            sessionCollected: 0,
            discoveredTotal: 0
        });

        // Start sliding watchdog timer and 5-minute overall safety ceiling
        resetWatchdogTimer(rewardsTab.id);
        maxDurationTimer = setTimeout(async () => {
            console.warn('Maximum overall duration reached (300s). Concluding collection.');
            await handleCollectionFinished(latestSessionCount, rewardsTab?.id, false);
        }, 300000);

        // Robust message trigger with fallback script injection
        for (let attempt = 0; attempt < 3; attempt++) {
            if (stopRequestedByUser) break;
            try {
                const response = await chrome.tabs.sendMessage(rewardsTab.id, { action: 'collectCoupons' });
                if (response && response.status === 'started') {
                    break;
                }
            } catch (err) {}

            try {
                await chrome.scripting.executeScript({
                    target: { tabId: rewardsTab.id },
                    files: ['content.js']
                });
            } catch (e) {}

            await new Promise(r => setTimeout(r, 400));
        }

        return { success: true, tabId: rewardsTab.id };

    } catch (error) {
        console.error('Error in reward flow:', error);

        clearAllTimers();

        if (error.message === 'LOGIN_REQUIRED') {
            return await handleLoginRequired(rewardsTab?.id);
        }

        await setAppState({
            status: 'error',
            phase: 'error',
            message: 'Unable to complete collection. Please try again.'
        });

        await detachDebuggerForTab(rewardsTab?.id);
        activeRewardTabId = null;

        return { success: false, error: error.message };
    }
}

/**
 * Bring rewards tab to foreground and prompt user to sign in
 */
async function handleLoginRequired(tabId) {
    clearAllTimers();
    const targetTabId = tabId || activeRewardTabId;
    if (targetTabId) {
        await chrome.tabs.update(targetTabId, { active: true }).catch(() => {});
        await detachDebuggerForTab(targetTabId);
    }
    await setAppState({
        status: 'error',
        phase: 'login_required',
        message: 'Please sign in to Amazon in the opened tab to collect coupons.',
        current: 0,
        total: 0,
        sessionCollected: 0
    });
    activeRewardTabId = null;
    return { success: false, error: 'Login required' };
}

/**
 * Handle collection finished or aborted: record statistics, preserve stopped state if aborted,
 * detach debugger, and leave rewards page open
 */
async function handleCollectionFinished(count, tabId, aborted = false, customMessage = null) {
    clearAllTimers();

    const targetTabId = tabId || activeRewardTabId;
    const wasAborted = Boolean(aborted || stopRequestedByUser);

    try {
        const collectedCount = typeof count === 'number' ? count : latestSessionCount;

        if (!wasAborted || collectedCount > 0) {
            await recordSessionStats(collectedCount, wasAborted ? 'stopped' : 'completed');
        }

        if (wasAborted) {
            await setAppState({
                status: 'stopped',
                phase: 'stopped',
                message: customMessage || (collectedCount > 0 ? `Collection stopped (${collectedCount} collected).` : 'Collection stopped.'),
                current: collectedCount,
                total: collectedCount,
                sessionCollected: collectedCount
            });
        } else {
            await setAppState({
                status: 'done',
                phase: 'done',
                message: collectedCount > 0
                    ? `All available coupons collected (${collectedCount} total).`
                    : 'All available coupons were already collected.',
                current: collectedCount,
                total: collectedCount,
                sessionCollected: collectedCount
            });
        }

        await detachDebuggerForTab(targetTabId);
        activeRewardTabId = null;

    } catch (err) {
        console.error('Error handling collection completion:', err);
    }
}

// Message listener
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.action === 'start') {
        startMobileRewardFlow().then(result => {
            sendResponse(result);
        });
        return true;
    }

    if (request.action === 'stop' || request.action === 'reset') {
        stopMobileRewardFlow().then(result => {
            sendResponse(result);
        });
        return true;
    }

    if (request.action === 'openRewards') {
        openOrFocusRewardsTab().then(() => {
            sendResponse({ success: true });
        });
        return true;
    }

    if (request.action === 'clearHistory') {
        (async () => {
            const stored = await chrome.storage.local.get(['appState']);
            if (stored.appState?.status === 'running') {
                sendResponse({ success: false, error: 'Cannot clear history while running' });
                return;
            }
            await chrome.storage.local.set({
                lastSessionCount: 0,
                totalCouponsCollected: 0,
                lastCollectionTime: '--',
                collectionHistory: [],
                appState: { ...DEFAULT_APP_STATE, updatedAt: Date.now() }
            });
            sendResponse({ success: true });
        })();
        return true;
    }

    if (request.action === 'loginRequired') {
        const tabId = sender.tab?.id || activeRewardTabId;
        handleLoginRequired(tabId).then(result => {
            sendResponse(result);
        });
        return true;
    }

    if (request.action === 'collectionProgress') {
        if (stopRequestedByUser) {
            sendResponse({ received: false });
            return true;
        }

        const current = request.current || 0;
        const total = request.total || 0;
        const sessionCollected = typeof request.sessionCollected === 'number' ? request.sessionCollected : current;
        const discoveredTotal = typeof request.discoveredTotal === 'number' ? request.discoveredTotal : undefined;
        latestSessionCount = sessionCollected;

        resetWatchdogTimer(sender.tab?.id || activeRewardTabId);

        const phase = request.phase || 'collecting';
        const message = request.message || (total > 0
            ? `Collecting coupon ${current} of ${total}...`
            : 'Collecting available coupons...');

        const updates = {
            status: 'running',
            phase,
            message,
            current,
            total,
            sessionCollected
        };
        if (typeof discoveredTotal === 'number') {
            updates.discoveredTotal = discoveredTotal;
        }

        setAppState(updates);

        sendResponse({ received: true });
        return true;
    }

    if (request.action === 'collectionFinished') {
        const tabId = sender.tab?.id || activeRewardTabId;
        handleCollectionFinished(request.count, tabId, Boolean(request.aborted)).then(() => {
            sendResponse({ success: true });
        });
        return true;
    }
});

// Clean up debugger and finalize state if the rewards tab is closed mid-run
chrome.tabs.onRemoved.addListener(async (tabId) => {
    if (attachedTabs.has(tabId)) {
        attachedTabs.delete(tabId);
    }
    if (activeRewardTabId === tabId) {
        activeRewardTabId = null;
        if (!stopRequestedByUser) {
            stopRequestedByUser = true;
            await handleCollectionFinished(
                latestSessionCount,
                null,
                true,
                latestSessionCount > 0
                    ? `Stopped — rewards tab closed (${latestSessionCount} collected).`
                    : 'Stopped — rewards tab was closed.'
            );
        }
    }
});

// Handle external debugger detach
chrome.debugger.onDetach.addListener((source, reason) => {
    if (source.tabId && attachedTabs.has(source.tabId)) {
        attachedTabs.delete(source.tabId);
    }
});
