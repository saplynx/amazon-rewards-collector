// Script for summary.html

document.addEventListener('DOMContentLoaded', async () => {
    const headerBadge = document.getElementById('headerBadge');
    const headerBadgeDot = document.getElementById('headerBadgeDot');
    const badgeText = document.getElementById('badgeText');

    const liveProgressContainer = document.getElementById('liveProgressContainer');
    const livePhaseTag = document.getElementById('livePhaseTag');
    const liveStatusText = document.getElementById('liveStatusText');
    const liveProgressFraction = document.getElementById('liveProgressFraction');
    const liveProgressBar = document.getElementById('liveProgressBar');

    const statusBanner = document.getElementById('statusBanner');
    const bannerTitle = document.getElementById('bannerTitle');
    const bannerSubtext = document.getElementById('bannerSubtext');
    const bannerIcon = document.getElementById('bannerIcon');

    const sessionCountEl = document.getElementById('sessionCount');
    const sessionSubtextEl = document.getElementById('sessionSubtext');
    const totalCountEl = document.getElementById('totalCount');
    const latestTimeEl = document.getElementById('latestTime');

    const collectAgainBtn = document.getElementById('collectAgainBtn');
    const collectAgainBtnText = document.getElementById('collectAgainBtnText');
    const stopCollectionBtn = document.getElementById('stopCollectionBtn');
    const openRewardsBtn = document.getElementById('openRewardsBtn');
    const resetStatsBtn = document.getElementById('resetStatsBtn');

    const historyTableBody = document.getElementById('historyTableBody');
    const emptyHistoryMsg = document.getElementById('emptyHistoryMsg');

    let renderSeq = 0;

    function getPhaseTag(phase) {
        if (phase === 'opening' || phase === 'emulating') return 'Step 1/4 · Preparing Mobile View';
        if (phase === 'waiting_page') return 'Step 2/4 · Loading Page';
        if (phase === 'scrolling_page') return 'Step 3/4 · Scrolling Feed';
        if (phase === 'scrolling_lists') return 'Step 3/4 · Expanding Lists';
        if (phase === 'collecting') return 'Step 4/4 · Collecting Coupons';
        if (phase === 'verifying') return 'Step 4/4 · Verifying Remaining';
        return 'Running';
    }

    /**
     * Render full state based on storage data (guarded against out-of-order async updates)
     */
    async function renderSummary() {
        const seq = ++renderSeq;
        try {
            const data = await chrome.storage.local.get([
                'appState',
                'lastSessionCount',
                'totalCouponsCollected',
                'lastCollectionTime',
                'collectionHistory'
            ]);
            if (seq !== renderSeq) return;

            const appState = data.appState || { status: 'idle', phase: 'idle' };
            const isRunning = appState.status === 'running';
            const isStopped = appState.status === 'stopped' || appState.phase === 'stopped';
            const isLoginRequired = appState.phase === 'login_required';

            const sessionCount = typeof appState.sessionCollected === 'number'
                ? appState.sessionCollected
                : (typeof data.lastSessionCount === 'number' ? data.lastSessionCount : 0);

            const totalCount = typeof data.totalCouponsCollected === 'number'
                ? data.totalCouponsCollected
                : 0;

            const latestTime = data.lastCollectionTime || (isRunning ? 'In progress...' : '--');
            const history = Array.isArray(data.collectionHistory) ? data.collectionHistory : [];

            // Stat cards
            sessionCountEl.textContent = sessionCount;
            totalCountEl.textContent = isRunning ? totalCount + sessionCount : totalCount;
            latestTimeEl.textContent = latestTime;

            if (isRunning) {
                sessionSubtextEl.textContent = 'Activating coupons in real-time...';
            } else if (appState.status === 'error') {
                sessionSubtextEl.textContent = isLoginRequired
                    ? 'Sign in required before collecting'
                    : 'Collection did not finish';
            } else if (isStopped) {
                sessionSubtextEl.textContent = sessionCount > 0
                    ? `${sessionCount} coupon${sessionCount > 1 ? 's' : ''} saved before stopping`
                    : 'Stopped before collecting coupons';
            } else if (sessionCount === 0 && history.length === 0 && appState.status === 'idle') {
                sessionSubtextEl.textContent = 'Ready to collect available rewards';
            } else if (sessionCount === 0) {
                sessionSubtextEl.textContent = 'No new uncollected coupons found';
            } else {
                sessionSubtextEl.textContent = `${sessionCount} new coupon${sessionCount > 1 ? 's' : ''} activated`;
            }

            // Action buttons
            collectAgainBtn.disabled = isRunning;
            collectAgainBtnText.textContent = isRunning ? 'Collecting...' : (history.length > 0 || isStopped ? 'Collect Again' : 'Start Collection');
            stopCollectionBtn.style.display = isRunning ? 'inline-flex' : 'none';
            resetStatsBtn.disabled = isRunning;

            // Header dot pulse
            headerBadgeDot.classList.toggle('dot-pulse', isRunning);

            // Live progress & status rendering
            if (isRunning) {
                liveProgressContainer.style.display = 'block';
                livePhaseTag.textContent = getPhaseTag(appState.phase);
                liveStatusText.textContent = appState.message || 'Collecting available coupons...';

                if (appState.total > 0) {
                    const pct = Math.min(100, Math.round((appState.current / appState.total) * 100));
                    liveProgressBar.classList.remove('indeterminate');
                    liveProgressBar.style.width = `${pct}%`;
                    liveProgressFraction.textContent = `${appState.current} / ${appState.total} (${pct}%)`;
                } else {
                    liveProgressBar.classList.add('indeterminate');
                    liveProgressBar.style.width = '';
                    liveProgressFraction.textContent = '';
                }

                statusBanner.style.display = 'none';

                headerBadge.style.backgroundColor = 'rgba(245, 158, 11, 0.15)';
                headerBadge.style.color = '#f59e0b';
                badgeText.textContent = 'In Progress';

            } else if (appState.status === 'done') {
                liveProgressContainer.style.display = 'none';
                liveProgressBar.classList.remove('indeterminate');

                statusBanner.style.display = 'flex';
                statusBanner.style.background = 'linear-gradient(135deg, #055a47, #067d62)';
                bannerTitle.textContent = sessionCount > 0
                    ? `Collected ${sessionCount} coupon${sessionCount > 1 ? 's' : ''}`
                    : 'All available coupons already collected';
                bannerSubtext.textContent = 'Your Amazon Rewards tab remains open so you can inspect or use your offers.';
                bannerIcon.textContent = '🎉';

                headerBadge.style.backgroundColor = '';
                headerBadge.style.color = '';
                badgeText.textContent = 'Completed';

            } else if (isStopped) {
                liveProgressContainer.style.display = 'none';
                liveProgressBar.classList.remove('indeterminate');

                statusBanner.style.display = 'flex';
                statusBanner.style.background = 'linear-gradient(135deg, #92400e, #d97706)';
                bannerTitle.textContent = 'Collection Stopped';
                bannerSubtext.textContent = appState.message || 'Stopped before finishing. Any collected coupons were saved.';
                bannerIcon.textContent = '⏹️';

                headerBadge.style.backgroundColor = 'rgba(245, 158, 11, 0.15)';
                headerBadge.style.color = '#f59e0b';
                badgeText.textContent = 'Stopped';

            } else if (appState.status === 'error') {
                liveProgressContainer.style.display = 'none';
                liveProgressBar.classList.remove('indeterminate');

                statusBanner.style.display = 'flex';
                statusBanner.style.background = 'linear-gradient(135deg, #7f1d1d, #b91c1c)';
                bannerTitle.textContent = isLoginRequired
                    ? 'Amazon Login Required'
                    : 'Unable to complete collection';
                bannerSubtext.textContent = appState.message || 'Please verify your Amazon login or connection and try again.';
                bannerIcon.textContent = '⚠️';

                headerBadge.style.backgroundColor = 'rgba(239, 68, 68, 0.15)';
                headerBadge.style.color = '#ef4444';
                badgeText.textContent = isLoginRequired ? 'Sign In' : 'Error';

            } else {
                liveProgressContainer.style.display = 'none';
                liveProgressBar.classList.remove('indeterminate');

                if (history.length > 0) {
                    statusBanner.style.display = 'flex';
                    statusBanner.style.background = 'linear-gradient(135deg, #055a47, #067d62)';
                    bannerTitle.textContent = 'Ready for next collection';
                    bannerSubtext.textContent = 'Click Collect Again whenever you want to check for new rewards.';
                    bannerIcon.textContent = '✓';
                } else {
                    statusBanner.style.display = 'none';
                }

                headerBadge.style.backgroundColor = '';
                headerBadge.style.color = '';
                badgeText.textContent = 'Ready';
            }

            // Render history table
            historyTableBody.innerHTML = '';
            if (history.length === 0) {
                emptyHistoryMsg.style.display = 'block';
            } else {
                emptyHistoryMsg.style.display = 'none';
                history.forEach(item => {
                    const row = document.createElement('tr');

                    const dateCell = document.createElement('td');
                    dateCell.textContent = item.date || 'Recent';

                    const statusCell = document.createElement('td');
                    const statusPill = document.createElement('span');
                    const itemStatus = item.status === 'stopped' ? 'stopped' : 'completed';
                    statusPill.className = `history-pill ${itemStatus}`;
                    statusPill.textContent = itemStatus === 'stopped' ? 'Stopped' : 'Completed';
                    statusCell.appendChild(statusPill);

                    const countCell = document.createElement('td');
                    const countSpan = document.createElement('span');
                    countSpan.style.fontWeight = '600';
                    countSpan.style.color = item.collectedInSession > 0 ? '#10b981' : 'var(--text-muted)';
                    countSpan.textContent = item.collectedInSession > 0
                        ? `+${item.collectedInSession}`
                        : (itemStatus === 'stopped' ? '0 (Stopped)' : '0 (Already collected)');
                    countCell.appendChild(countSpan);

                    const durationCell = document.createElement('td');
                    durationCell.textContent = typeof item.durationSec === 'number' ? `${item.durationSec}s` : '--';

                    const totalCell = document.createElement('td');
                    totalCell.textContent = item.totalToDate ?? '--';

                    row.appendChild(dateCell);
                    row.appendChild(statusCell);
                    row.appendChild(countCell);
                    row.appendChild(durationCell);
                    row.appendChild(totalCell);
                    historyTableBody.appendChild(row);
                });
            }
        } catch (e) {
            console.error('Failed to render summary data:', e);
        }
    }

    await renderSummary();

    chrome.storage.onChanged.addListener((changes, areaName) => {
        if (areaName === 'local') {
            renderSummary();
        }
    });

    collectAgainBtn.addEventListener('click', async () => {
        collectAgainBtn.disabled = true;
        collectAgainBtnText.textContent = 'Starting...';

        try {
            await chrome.runtime.sendMessage({ action: 'start' });
        } catch (err) {
            console.error('Failed to trigger collection:', err);
            collectAgainBtn.disabled = false;
            collectAgainBtnText.textContent = 'Collect Again';
        }
    });

    if (stopCollectionBtn) {
        stopCollectionBtn.addEventListener('click', async () => {
            try {
                stopCollectionBtn.disabled = true;
                await chrome.runtime.sendMessage({ action: 'stop' });
            } catch (err) {
                console.error('Failed to stop collection:', err);
            } finally {
                stopCollectionBtn.disabled = false;
            }
        });
    }

    openRewardsBtn.addEventListener('click', () => {
        chrome.runtime.sendMessage({ action: 'openRewards' }).catch(() => {
            chrome.tabs.create({ url: 'https://www.amazon.in/h/rewards' });
        });
    });

    resetStatsBtn.addEventListener('click', async () => {
        try {
            await chrome.runtime.sendMessage({ action: 'clearHistory' });
            await renderSummary();
        } catch (e) {
            console.error('Failed to clear stats:', e);
        }
    });
});
