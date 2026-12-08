"use client";

import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { motion } from "framer-motion";
import { supabase } from "../../../lib/supabase";
import { isAdminRole } from "../../../lib/roles";
import AdminShell from "../../../components/AdminShell";
import {
	FaCog,
	FaSave,
	FaClock,
	FaLock,
	FaUnlock,
	FaPlay,
	FaStop,
	FaArrowLeft,
	FaDatabase,
	FaCheck,
	FaTimes,
	FaExclamationTriangle,
	FaBullhorn,
} from "react-icons/fa";

const withTimeout = (promise, ms) =>
	Promise.race([
		promise,
		new Promise((_, reject) =>
			setTimeout(() => reject(new Error(`Request timed out after ${ms}ms`)), ms)
		),
	]);

export default function QuizSettingsAdmin() {
	const [settings, setSettings] = useState({
		is_active: false,
		time: 60,
		questions: 100,
		start_time: "",
		end_time: "",
		practice_mode: false, // New field for practice mode
		// Forces this org's settings on every descendant org regardless of
		// their own overrides -- for shared mandatory events (e.g. the
		// annual Regional Quiz), not everyday use.
		force_override: false,
	});
	const [loading, setLoading] = useState(true);
	const [loadError, setLoadError] = useState(false);
	const [saving, setSaving] = useState(false);
	const [message, setMessage] = useState("");
	const [currentUser, setCurrentUser] = useState(null);
	const [orgName, setOrgName] = useState("");
	// True when the admin's own org has no settings row of its own yet and
	// the form was pre-filled from whatever ancestor (province/region) it
	// currently inherits -- saving creates this org's own override rather
	// than editing the ancestor's row, so this needs to be visible.
	const [inheritedFrom, setInheritedFrom] = useState(null);
	const [inheritedFromName, setInheritedFromName] = useState("");
	const [warnings, setWarnings] = useState([]);
	const router = useRouter();

	const loadUser = async () => {
		const {
			data: { user },
		} = await supabase.auth.getUser();
		if (!user) {
			router.push("/authenticate");
			return;
		}
		const { data: profile } = await supabase
			.from("users_profile")
			.select("role, org_id")
			.eq("id", user.id)
			.single();
		if (!isAdminRole(profile?.role)) {
			router.push("/authenticate");
			return;
		}
		setCurrentUser({ ...user, ...profile });
		if (profile.org_id) {
			const { data: org } = await supabase
				.from("organizations")
				.select("name")
				.eq("id", profile.org_id)
				.maybeSingle();
			setOrgName(org?.name || "");
		}
		return profile;
	};

	const applySettingsData = (data) => {
		setSettings({
			is_active: data.is_active || false,
			time: data.time || 60,
			questions: data.questions || 100,
			start_time: data.start_time
				? new Date(data.start_time).toISOString().slice(0, 16)
				: "",
			end_time: data.end_time
				? new Date(data.end_time).toISOString().slice(0, 16)
				: "",
			practice_mode: data.practice_mode || false,
			force_override: data.force_override || false,
		});
	};

	const loadSettings = async (orgId) => {
		setLoading(true);
		setLoadError(false);
		try {
			if (!orgId) {
				setLoading(false);
				return;
			}

			// This org's own row, scoped (20240101000037) -- editing it must
			// never silently fall through to another province's settings.
			const { data: ownRow, error: ownError } = await withTimeout(
				supabase.from("quiz_settings").select("*").eq("org_id", orgId).maybeSingle(),
				10000
			);
			if (ownError) throw ownError;

			if (ownRow) {
				setInheritedFrom(null);
				applySettingsData(ownRow);
				return;
			}

			// No override of their own yet -- show what's currently in
			// effect via inheritance as a starting point, but saving will
			// create this org's own row, not edit the inherited one.
			const { data: effectiveRows, error: effectiveError } = await withTimeout(
				supabase.rpc("my_effective_quiz_settings"),
				10000
			);
			if (effectiveError) throw effectiveError;

			const effective = effectiveRows?.[0];
			if (effective) {
				setInheritedFrom(effective.org_id);
				const { data: ancestorOrg } = await supabase
					.from("organizations")
					.select("name")
					.eq("id", effective.org_id)
					.maybeSingle();
				setInheritedFromName(ancestorOrg?.name || "an ancestor org");
				applySettingsData(effective);
			} else {
				setInheritedFrom(null);
			}
		} catch (err) {
			console.error("Error:", err);
			if (
				err.message?.includes("timed out") ||
				err.message?.includes("fetch") ||
				err.message?.includes("network")
			) {
				setLoadError(true);
			}
		} finally {
			setLoading(false);
		}
	};

	useEffect(() => {
		(async () => {
			const profile = await loadUser();
			await loadSettings(profile?.org_id);
		})();
	}, []);

	// Hard rules (block save) vs. soft warnings (shown, but saveable --
	// an admin may genuinely mean a window that already started, or a
	// multi-day event). Returns { errors, warnings }.
	const validateSettings = () => {
		const errors = [];
		const warns = [];
		const time = Number(settings.time);
		const questions = Number(settings.questions);

		if (!Number.isFinite(time) || time <= 0) {
			errors.push("Time limit must be a positive number of minutes.");
		} else if (time > 480) {
			errors.push("Time limit over 8 hours (480 minutes) isn't realistic for a single sitting.");
		}

		if (!Number.isInteger(questions) || questions <= 0) {
			errors.push("Question count must be a positive whole number.");
		} else if (questions > 1000) {
			errors.push("1000+ questions isn't realistic for a single quiz.");
		}

		if (settings.is_active && (!settings.start_time || !settings.end_time)) {
			errors.push("Real Quiz Mode is enabled, but Start Time and/or End Time is empty.");
		}

		if (settings.start_time && settings.end_time) {
			const start = new Date(settings.start_time);
			const end = new Date(settings.end_time);
			const now = new Date();

			if (end <= start) {
				errors.push("End Time must be after Start Time.");
			} else {
				const durationMin = (end - start) / 60000;
				if (durationMin < 5) {
					warns.push(`This window is only ${Math.round(durationMin)} minute(s) long -- double-check that's intentional.`);
				} else if (durationMin > 48 * 60) {
					warns.push(`This window spans ${(durationMin / 60 / 24).toFixed(1)} days -- unusually long for a real quiz.`);
				}
			}

			if (settings.is_active && end < now) {
				warns.push("End Time is already in the past, but Real Quiz Mode is enabled -- students won't be able to take it.");
			}
			if (start.getFullYear() - now.getFullYear() >= 2) {
				warns.push("Start Time is more than a year out -- check the year wasn't mistyped.");
			}
		}

		if (settings.force_override && !settings.is_active) {
			errors.push("Force Regional Override only takes effect while Real Quiz Mode is also enabled.");
		}
		if (settings.force_override) {
			warns.push(
				"Force Regional Override is ON -- every zone, area, and parish under this organization will use THESE settings instead of their own while it's active. Turn it off once the event ends."
			);
		}

		return { errors, warnings: warns };
	};

	const handleSave = async () => {
		setMessage("");
		setWarnings([]);

		if (!currentUser?.org_id) {
			setMessage("Error: your account has no assigned organization, so there's nothing to scope these settings to. Contact a super admin.");
			return;
		}

		const { errors, warnings: softWarnings } = validateSettings();
		if (errors.length > 0) {
			setMessage("Error: " + errors.join(" "));
			return;
		}

		setSaving(true);
		try {
			const { data, error } = await supabase
				.from("quiz_settings")
				.upsert(
					{
						org_id: currentUser.org_id,
						is_active: settings.is_active,
						time: settings.time,
						questions: settings.questions,
						start_time: settings.start_time,
						end_time: settings.end_time,
						practice_mode: settings.practice_mode,
						force_override: settings.force_override,
					},
					{ onConflict: "org_id" }
				)
				.select();

			if (error) {
				setMessage(`Error: ${error.message}`);
			} else if (!data || data.length === 0) {
				// RLS matched zero rows -- looks identical to success unless
				// checked explicitly (the exact bug this migration fixes).
				setMessage("Error: save didn't apply -- you may not have permission to edit this organization's settings.");
			} else {
				setInheritedFrom(null);
				setWarnings(softWarnings);
				setMessage(
					softWarnings.length > 0
						? "Settings saved, but see the warnings below."
						: "Settings saved successfully!"
				);
			}
		} catch (err) {
			setMessage(`Error: ${err.message}`);
		} finally {
			setSaving(false);
		}
	};

	const handleBackToAdmin = () => {
		router.push("/admin/dashboard");
	};

	if (loadError) {
		return (
			<div className="min-h-screen bg-background flex items-center justify-center p-4">
				<div className="text-center bg-white p-8 rounded-2xl shadow-xl max-w-sm w-full">
					<FaExclamationTriangle className="text-red-500 text-5xl mx-auto mb-4" />
					<h2 className="font-display text-xl font-bold text-gray-800 mb-2">Network Error</h2>
					<p className="text-gray-600 mb-6">
						We couldn't connect to the server. Please check your internet connection and try again.
					</p>
					<button
						onClick={() => loadSettings(currentUser?.org_id)}
						className="w-full px-4 py-3 bg-brand-600 text-white rounded-lg hover:bg-brand-700 transition-colors font-medium">
						Retry Connection
					</button>
				</div>
			</div>
		);
	}

	if (loading) {
		return (
			<div className="min-h-screen flex items-center justify-center bg-background">
				<div className="text-center">
					<div className="animate-spin rounded-full h-12 w-12 border-b-2 border-brand-600 mx-auto mb-4"></div>
					<p className="text-gray-600">Loading settings...</p>
				</div>
			</div>
		);
	}

	return (
		<AdminShell user={currentUser} orgName={orgName} active="settings">
			<div className="max-w-4xl mx-auto p-4 sm:p-8">
				{/* Header */}
				<motion.div
					initial={{ opacity: 0, y: -20 }}
					animate={{ opacity: 1, y: 0 }}
					className="flex items-center justify-between mb-8">
					<div className="flex items-center space-x-4">
						<div className="flex items-center space-x-3">
							<div className="w-12 h-12 bg-gradient-to-br from-brand-500 to-brand-700 rounded-xl flex items-center justify-center">
								<FaCog className="text-white text-xl" />
							</div>
							<h1 className="font-display text-3xl font-bold text-gray-900">
								Quiz Settings Admin
							</h1>
						</div>
					</div>
				</motion.div>

				<div className="bg-blue-50 border border-blue-200 text-blue-800 rounded-lg p-3 mb-4 text-sm">
					Managing quiz settings for <strong>{orgName || "your organization"}</strong> only -- other
					provinces are unaffected.
				</div>

				{inheritedFrom && (
					<div className="bg-amber-50 border border-amber-200 text-amber-800 rounded-lg p-3 mb-4 text-sm">
						{orgName || "This organization"} has no settings of its own yet -- showing what's
						currently inherited from <strong>{inheritedFromName}</strong>. Saving creates your own
						override instead of changing theirs.
					</div>
				)}

				<motion.div
					initial={{ opacity: 0, y: 20 }}
					animate={{ opacity: 1, y: 0 }}
					transition={{ delay: 0.1 }}
					className="bg-white rounded-xl shadow-lg p-6">
					<div className="space-y-6">
						{/* Mode Toggles Section */}
						<div className="space-y-6">
							<h2 className="text-xl font-semibold text-gray-900 mb-4 flex items-center gap-2">
								<FaDatabase className="text-brand-600" />
								Quiz Mode Settings
							</h2>

							{/* Real Quiz Mode Toggle */}
							<div className="bg-gray-50 rounded-lg p-4">
								<label className="flex items-center space-x-3">
									<input
										type="checkbox"
										checked={settings.is_active}
										onChange={(e) =>
											setSettings({ ...settings, is_active: e.target.checked })
										}
										className="w-5 h-5 text-brand-600 bg-gray-100 border-gray-300 rounded focus:ring-brand-500 focus:ring-2"
									/>
									<div className="flex items-center gap-2">
										{settings.is_active ? (
											<FaLock className="text-red-500" />
										) : (
											<FaUnlock className="text-gray-400" />
										)}
										<span className="font-semibold text-gray-900">
											Enable Real Quiz Mode
										</span>
									</div>
								</label>
								<p className="text-sm text-gray-600 mt-2 ml-8">
									When enabled, students can take the real quiz during the
									specified time period.
								</p>
							</div>

							{/* Practice Mode Toggle */}
							<div className="bg-gray-50 rounded-lg p-4">
								<label className="flex items-center space-x-3">
									<input
										type="checkbox"
										checked={settings.practice_mode}
										onChange={(e) =>
											setSettings({
												...settings,
												practice_mode: e.target.checked,
											})
										}
										className="w-5 h-5 text-brand-600 bg-gray-100 border-gray-300 rounded focus:ring-brand-500 focus:ring-2"
									/>
									<div className="flex items-center gap-2">
										{settings.practice_mode ? (
											<FaPlay className="text-green-500" />
										) : (
											<FaStop className="text-gray-400" />
										)}
										<span className="font-semibold text-gray-900">
											Enable Practice Mode
										</span>
									</div>
								</label>
								<p className="text-sm text-gray-600 mt-2 ml-8">
									When enabled, students can practice when real quiz is not
									active. When disabled, only real quiz mode is available.
								</p>
							</div>

							{/* Force Regional Override -- rare, deliberately set apart */}
							<div className="bg-amber-50 border-2 border-amber-300 rounded-lg p-4">
								<label className="flex items-center space-x-3">
									<input
										type="checkbox"
										checked={settings.force_override}
										onChange={(e) =>
											setSettings({
												...settings,
												force_override: e.target.checked,
											})
										}
										className="w-5 h-5 text-amber-600 bg-gray-100 border-gray-300 rounded focus:ring-amber-500 focus:ring-2"
									/>
									<div className="flex items-center gap-2">
										<FaBullhorn className="text-amber-600" />
										<span className="font-semibold text-amber-900">
											Force Regional Override
										</span>
									</div>
								</label>
								<p className="text-sm text-amber-800 mt-2 ml-8">
									For a shared, mandatory event only (e.g. the annual Regional
									Quiz) -- while ON and Real Quiz Mode is active, every zone,
									area, and parish under {orgName || "this organization"} uses
									THESE settings instead of their own, even if they've saved a
									different schedule. Remember to turn it off once the event
									ends.
								</p>
							</div>
						</div>

						{/* Mode Status Display */}
						<div className="bg-brand-50 rounded-lg p-4">
							<h4 className="font-semibold mb-3 text-brand-800">
								Current Mode Status:
							</h4>
							<div className="space-y-3">
								<div className="flex items-center justify-between">
									<span className="text-sm font-medium text-gray-600">
										Real Quiz Mode
									</span>
									<div className="flex items-center gap-2">
										{settings.is_active ? (
											<FaCheck className="text-green-600" />
										) : (
											<FaTimes className="text-red-600" />
										)}
										<span
											className={`px-3 py-1 rounded-full text-xs font-semibold ${
												settings.is_active
													? "bg-green-100 text-green-800"
													: "bg-red-100 text-red-800"
											}`}>
											{settings.is_active ? "Enabled" : "Disabled"}
										</span>
									</div>
								</div>
								<div className="flex items-center justify-between">
									<span className="text-sm font-medium text-gray-600">
										Practice Mode
									</span>
									<div className="flex items-center gap-2">
										{settings.practice_mode ? (
											<FaCheck className="text-green-600" />
										) : (
											<FaTimes className="text-red-600" />
										)}
										<span
											className={`px-3 py-1 rounded-full text-xs font-semibold ${
												settings.practice_mode
													? "bg-green-100 text-green-800"
													: "bg-red-100 text-red-800"
											}`}>
											{settings.practice_mode ? "Enabled" : "Disabled"}
										</span>
									</div>
								</div>
								<div className="flex items-center justify-between">
									<span className="text-sm font-medium text-gray-600">
										Force Regional Override
									</span>
									<div className="flex items-center gap-2">
										{settings.force_override ? (
											<FaCheck className="text-green-600" />
										) : (
											<FaTimes className="text-red-600" />
										)}
										<span
											className={`px-3 py-1 rounded-full text-xs font-semibold ${
												settings.force_override
													? "bg-amber-100 text-amber-800"
													: "bg-red-100 text-red-800"
											}`}>
											{settings.force_override ? "ON" : "Off"}
										</span>
									</div>
								</div>
							</div>
						</div>

						{/* Quiz Configuration Section */}
						<div className="space-y-6">
							<h2 className="text-xl font-semibold text-gray-900 mb-4 flex items-center gap-2">
								<FaClock className="text-brand-600" />
								Quiz Configuration
							</h2>

							<div className="grid grid-cols-1 md:grid-cols-2 gap-6">
								<div>
									<label className="block text-sm font-medium mb-2 text-gray-700">
										Time Limit (minutes)
									</label>
									<input
										type="number"
										value={settings.time}
										onChange={(e) =>
											setSettings({
												...settings,
												time: parseInt(e.target.value),
											})
										}
										className="w-full p-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-brand-500 focus:border-transparent"
									/>
								</div>

								<div>
									<label className="block text-sm font-medium mb-2 text-gray-700">
										Question Count
									</label>
									<input
										type="number"
										value={settings.questions}
										onChange={(e) =>
											setSettings({
												...settings,
												questions: parseInt(e.target.value),
											})
										}
										className="w-full p-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-brand-500 focus:border-transparent"
									/>
								</div>
							</div>

							<div className="grid grid-cols-1 md:grid-cols-2 gap-6">
								<div>
									<label className="block text-sm font-medium mb-2 text-gray-700">
										Start Time
									</label>
									<input
										type="datetime-local"
										value={settings.start_time}
										onChange={(e) =>
											setSettings({ ...settings, start_time: e.target.value })
										}
										className="w-full p-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-brand-500 focus:border-transparent"
									/>
								</div>

								<div>
									<label className="block text-sm font-medium mb-2 text-gray-700">
										End Time
									</label>
									<input
										type="datetime-local"
										value={settings.end_time}
										onChange={(e) =>
											setSettings({ ...settings, end_time: e.target.value })
										}
										className="w-full p-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-brand-500 focus:border-transparent"
									/>
								</div>
							</div>
						</div>

						{/* Message Display */}
						{message && (
							<motion.div
								initial={{ opacity: 0, y: 10 }}
								animate={{ opacity: 1, y: 0 }}
								className={`p-4 rounded-lg ${
									message.includes("Error")
										? "bg-red-100 text-red-700 border border-red-200"
										: "bg-green-100 text-green-700 border border-green-200"
								}`}>
								{message}
							</motion.div>
						)}

						{/* Irregularity Warnings */}
						{warnings.length > 0 && (
							<motion.div
								initial={{ opacity: 0, y: 10 }}
								animate={{ opacity: 1, y: 0 }}
								className="p-4 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 space-y-1">
								<p className="font-semibold flex items-center gap-2">
									<FaExclamationTriangle /> Saved, but double-check these:
								</p>
								<ul className="list-disc list-inside text-sm">
									{warnings.map((w, i) => (
										<li key={i}>{w}</li>
									))}
								</ul>
							</motion.div>
						)}

						{/* Action Buttons */}
						<div className="flex gap-4 pt-4">
							<button
								onClick={handleSave}
								disabled={saving}
								className="flex-1 bg-brand-600 text-white py-3 px-6 rounded-lg hover:bg-brand-700 disabled:opacity-50 transition-colors flex items-center justify-center gap-2 font-medium">
								<FaSave />
								{saving ? "Saving..." : "Save Settings"}
							</button>
							<button
								onClick={handleBackToAdmin}
								className="px-6 py-3 bg-gray-600 text-white rounded-lg hover:bg-gray-700 transition-colors flex items-center gap-2 font-medium">
								<FaArrowLeft />
								Back to Admin
							</button>
						</div>
					</div>
				</motion.div>
			</div>
		</AdminShell>
	);
}
