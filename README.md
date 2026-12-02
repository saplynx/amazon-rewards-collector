# Amazon Rewards Coupon Collector Chrome Extension

Chrome extension that collects available coupons and rewards on the Amazon Rewards page (`amazon.in/h/rewards`) using mobile device emulation (`393 x 852`) and realistic manual-paced scrolling and clicks.

## Features

- **Single Click ("Start")**: Opens or focuses `amazon.in/h/rewards`, configures mobile view emulation (`393 x 852` viewport + mobile User-Agent), reloads into the mobile rewards layout, scrolls vertically and horizontally through reward lists, and collects available coupons with realistic pacing.
- **Live Popup & Summary Dashboard**: Tracks real-time progress across page load, vertical discovery, carousel expansion, and coupon collection, with a live **Stop** button and session history (`summary.html`).
- **Keeps Rewards Tab Open**: Leaves your Amazon Rewards tab open after completion or stop so you can inspect and redeem collected offers immediately.

## Installation

1. Download or clone this repository
2. Open Chrome and go to `chrome://extensions/`
3. Enable "Developer mode" in the top right
4. Click "Load unpacked" and select the folder containing these files
5. The extension should now be installed

## Usage

1. Click the extension icon in the Chrome toolbar.
2. Click **"Start"**.
3. The extension will automatically:
   - Prepare the Amazon Rewards page in mobile layout and wait for it to load
   - Scroll to the bottom and expand horizontal reward carousels until all cards load
   - Collect all available coupons while showing live progress in the popup and Summary page
   - Preserve your collected session stats and history in the Summary page

## Safety Note

This extension simulates user clicks with realistic intervals. Use at your own risk and ensure you comply with Amazon's terms of service.
