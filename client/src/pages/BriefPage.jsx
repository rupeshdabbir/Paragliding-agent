import DashboardPage from './DashboardPage.jsx';

/**
 * Legacy `/brief` route cleanly renders the v12 Pilot Dashboard so existing
 * bookmarks, shortcuts, and tests continue to work identically.
 */
export default function BriefPage(props) {
    return <DashboardPage {...props} />;
}
