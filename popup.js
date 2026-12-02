// Popup script for Amazon Rewards Coupon Collector

document.addEventListener('DOMContentLoaded', async () => {
    const startBtn = document.getElementById('startBtn');
    const stopBtn = document.getElementById('stopBtn');
    const loginBtn = document.getElementById('loginBtn');
    const statusBadge = document.getElementById('statusBadge');
    const statusDot = document.getElementById('statusDot');
    const statusBadgeText = document.getElementById('statusBadgeText');
    const miniSessionCount = document.getElementById('miniSessionCount');
    const miniTotalCount = document.getElementById('miniTotalCount');
    const statusDiv = document.getElementById('status');
    const progressBox = document.getElementById('progressBox');
    const progressLabel = document.getElementById('progressLabel');
    const progressFraction = document.getElementById('progressFraction');
    const progressBar = document.getElementById('progressBar');
    const openRewardsLink = document.getElementById('openRewardsLink');
    const viewSummaryLink = document.getElementById('viewSummaryLink');

    let renderSeq = 0;

    /**
     * Map internal phase identifiers to concise step labels
     */
    function getPhaseLabel(appState) {
        const phase = appState.phase || 'idle';
        if (phase === 'opening' || phase === 'emulating') return 'Step 1/4 · Preparing Mobile View';
        if (phase === 'waiting_page') return 'Step 2/4 · Loading Page';
        if (phase === 'scrolling_page') return 'Step 3/4 · Scrolling Feed';
        if (phase === 'scrolling_lists') return 'Step 3/4 · Expanding Lists';
        if (phase === 'collecting') {
            if (appState.total > 0) {
                const pct = Math.min(100, Math.round((appState.current / appState.total) * 100));
                return `Step 4/4 · Collecting (${pct}%)`;
            }
            return 'Step 4/4 · Scanning Rewards';
        }
        if (phase === 'verifying') return 'Step 4/4 · Verifying Remaining';
        return appState.message || 'Working...';
    }

    /**
     * Render popup UI from centralized storage data
     */
    async function renderPopup() {
        const seq = ++renderSeq;
        try {
            const data = await chrome.storage.local.get([
                'appState',
                'lastSessionCount',
                'totalCouponsCollected'
            ]);
            if (seq !== renderSeq) return;

            const appState = data.appState || {
                status: 'idle',
                phase: 'idle',
                message: 'Click Start to collect all available rewards',
                current: 0,
                total: 0,
                sessionCollected: 0
            };

            const isRunning = appState.status === 'running';
            const isStopped = appState.status === 'stopped' || appState.phase === 'stopped';
            const isLoginRequired = appState.phase === 'login_required';

            const sessionCount = typeof appState.sessionCollected === 'number'
                ? appState.sessionCollected
                : (typeof data.lastSessionCount === 'number' ? data.lastSessionCount : 0);
            const storedTotal = typeof data.totalCouponsCollected === 'number'
                ? data.totalCouponsCollected
                : 0;

            miniSessionCount.textContent = sessionCount;
            miniTotalCount.textContent = isRunning ? storedTotal + sessionCount : storedTotal;

            // Buttons
            startBtn.disabled = isRunning;
            startBtn.textContent = isRunning ? 'Collecting...' : (isStopped || appState.status === 'error' ? 'Run Again' : 'Start');
            stopBtn.style.display = isRunning ? 'flex' : 'none';
            loginBtn.style.display = isLoginRequired ? 'flex' : 'none';

            // Header badge
            statusBadge.className = 'status-badge';
            statusDot.className = 'badge-dot';
            if (isRunning) {
                statusBadge.classList.add('running');
                statusDot.classList.add('pulse');
                statusBadgeText.textContent = 'Running';
            } else if (appState.status === 'done') {
                statusBadge.classList.add('done');
                statusBadgeText.textContent = 'Done';
            } else if (isStopped) {
                statusBadge.classList.add('stopped');
                statusBadgeText.textContent = 'Stopped';
            } else if (appState.status === 'error') {
                statusBadge.classList.add('error');
                statusBadgeText.textContent = isLoginRequired ? 'Sign In' : 'Error';
            } else {
                statusBadgeText.textContent = 'Ready';
            }

            // Status card text & accent
            statusDiv.textContent = appState.message || 'Click Start to collect all available rewards';
            if (appState.status === 'error') {
                statusDiv.style.color = '#ef4444';
            } else if (appState.status === 'done') {
                statusDiv.style.color = '#10b981';
            } else if (isRunning || isStopped) {
                statusDiv.style.color = '#f59e0b';
            } else {
                statusDiv.style.color = '';
            }

            // Progress bar
            if (isRunning) {
                progressBox.style.display = 'block';
                progressLabel.textContent = getPhaseLabel(appState);

                if (appState.total > 0) {
                    const pct = Math.min(100, Math.round((appState.current / appState.total) * 100));
                    progressBar.classList.remove('indeterminate');
                    progressBar.style.width = `${pct}%`;
                    progressFraction.textContent = `${appState.current} / ${appState.total}`;
                } else {
                    progressBar.classList.add('indeterminate');
                    progressBar.style.width = '';
                    progressFraction.textContent = '';
                }
            } else {
                progressBox.style.display = 'none';
                progressBar.classList.remove('indeterminate');
                progressBar.style.width = '0%';
                progressFraction.textContent = '';
            }
        } catch (e) {
            console.warn('Could not read popup state:', e);
        }
    }

    await renderPopup();

    chrome.storage.onChanged.addListener((changes, areaName) => {
        if (areaName === 'local') {
            renderPopup();
        }
    });

    startBtn.addEventListener('click', async () => {
        try {
            startBtn.disabled = true;
            startBtn.textContent = 'Collecting...';
            stopBtn.style.display = 'flex';
            loginBtn.style.display = 'none';
            statusDiv.textContent = 'Opening Amazon Rewards...';
            statusDiv.style.color = '#f59e0b';

            await chrome.runtime.sendMessage({ action: 'start' });
        } catch (error) {
            console.error('Error triggering start flow:', error);
            startBtn.disabled = false;
            startBtn.textContent = 'Start';
            stopBtn.style.display = 'none';
            statusDiv.textContent = 'Unable to start collection. Please try again.';
            statusDiv.style.color = '#ef4444';
        }
    });

    stopBtn.addEventListener('click', async () => {
        try {
            stopBtn.disabled = true;
            stopBtn.textContent = 'Stopping...';
            await chrome.runtime.sendMessage({ action: 'stop' });
        } catch (err) {
            console.error('Error stopping flow:', err);
        } finally {
            stopBtn.disabled = false;
            stopBtn.textContent = 'Stop';
        }
    });

    loginBtn.addEventListener('click', async () => {
        try {
            await chrome.runtime.sendMessage({ action: 'openRewards' });
        } catch (e) {}
    });

    if (openRewardsLink) {
        openRewardsLink.addEventListener('click', (e) => {
            e.preventDefault();
            chrome.runtime.sendMessage({ action: 'openRewards' }).catch(() => {
                chrome.tabs.create({ url: 'https://www.amazon.in/h/rewards' });
            });
        });
    }

    if (viewSummaryLink) {
        viewSummaryLink.addEventListener('click', (e) => {
            e.preventDefault();
            const summaryUrl = chrome.runtime.getURL('summary.html');
            chrome.tabs.query({ url: summaryUrl }, (tabs) => {
                if (tabs && tabs.length > 0) {
                    chrome.tabs.update(tabs[0].id, { active: true });
                } else {
                    chrome.tabs.create({ url: summaryUrl });
                }
            });
        });
    }
});
