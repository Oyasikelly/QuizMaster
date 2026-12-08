"use client";

import React, { useState, useCallback, useEffect } from "react";
import {
	FaUser,
	FaEnvelope,
	FaLock,
	FaEye,
	FaEyeSlash,
	FaCrown,
	FaGraduationCap,
	FaKey,
	FaBuilding,
} from "react-icons/fa";
import { useRouter } from "next/navigation";
import { motion } from "framer-motion";
import {
	Brain,
	XCircle,
	ArrowRight,
	CheckCircle,
	Sparkles,
	Shield,
} from "lucide-react";

import { supabase } from "../../lib/supabase";
import LandingPage from "../../components/LandingPage";
import { useAuth } from "../../contexts/AuthContext";
import { isAdminRole } from "../../lib/roles";

const AuthPage = () => {
	const [isSigningUp, setIsSigningUp] = useState(true);
	const [showPassword, setShowPassword] = useState(false);
	const [showAdminCode, setShowAdminCode] = useState(false);
	const [formData, setFormData] = useState({
		email: "",
		password: "",
		role: "student", // Default role
		adminCode: "",
	});
	const [error, setError] = useState("");
	const [successMessage, setSuccessMessage] = useState("");
	const [isLoading, setIsLoading] = useState(false);
	// True while exchanging the `?code=` Supabase appends to the signup
	// confirmation link (emailRedirectTo points here) for a real session --
	// shown instead of the form so a just-confirmed user never has to
	// manually log in right after clicking the email link.
	const [confirmingEmail, setConfirmingEmail] = useState(false);
	const router = useRouter();
	const { setSignupRoleData, user, userProfile, loading: authLoading } = useAuth();

	// Admin invite code (you can change this or make it environment variable)
	const ADMIN_INVITE_CODE = process.env.NEXT_PUBLIC_ADMIN_INVITE_CODE;

	useEffect(() => {
		if (error) {
			const timer = setTimeout(() => setError(""), 2000);
			return () => clearTimeout(timer);
		}
	}, [error]);

	// Supabase's own session (cookie-backed, refreshed automatically) was
	// never the problem here -- confirmed via the dashboard that neither
	// session timebox nor inactivity timeout is set. This page just never
	// checked it: landing on /authenticate with a still-valid session
	// (a bookmark, the PWA's start screen, "back" after a few hours) showed
	// the login form regardless, so every return visit looked exactly like
	// a forced logout even though nothing had actually expired.
	useEffect(() => {
		if (authLoading || !user) return;
		if (!userProfile) {
			router.push("/setup-profile");
			return;
		}
		router.push(isAdminRole(userProfile.role) ? "/admin/dashboard" : "/student/home");
	}, [authLoading, user, userProfile, router]);

	// Reads window.location.search directly rather than useSearchParams()
	// so this page can stay statically rendered (useSearchParams forces a
	// Suspense boundary / dynamic rendering in the App Router).
	useEffect(() => {
		const code = new URLSearchParams(window.location.search).get("code");
		if (!code) return;

		const confirmAndRedirect = async () => {
			setConfirmingEmail(true);
			const { data, error: exchangeError } = await supabase.auth.exchangeCodeForSession(code);

			if (exchangeError || !data?.user) {
				setConfirmingEmail(false);
				setIsSigningUp(false);
				setError("This confirmation link is invalid or has expired. Please sign in.");
				return;
			}

			const { data: userProfile, error: profileError } = await supabase
				.from("users_profile")
				.select("role")
				.eq("id", data.user.id)
				.single();

			if (profileError && profileError.code !== "PGRST116") {
				setConfirmingEmail(false);
				setError("Email confirmed, but we couldn't load your profile. Please sign in.");
				setIsSigningUp(false);
				return;
			}

			if (!userProfile) {
				router.push("/setup-profile");
				return;
			}

			router.push(isAdminRole(userProfile.role) ? "/admin/dashboard" : "/student/home");
		};

		confirmAndRedirect();
	}, [router]);

	const handleChange = useCallback((e) => {
		const { name, value } = e.target;
		setFormData((prev) => ({
			...prev,
			[name]: value,
		}));

		// Show admin code field when admin role is selected
		if (name === "role") {
			setShowAdminCode(value === "admin");
		}
	}, []);

	const handleSubmit = useCallback(
		async (e) => {
			e.preventDefault();
			setIsLoading(true);
			setError("");

			if (isSigningUp) {
				const { email, password, role, adminCode } = formData;

				// Validation
				if (!email || !password) {
					setError("Email and password are required.");
					setIsLoading(false);
					return;
				}

				if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
					setError("Invalid email format.");
					setIsLoading(false);
					return;
				}

				if (password.length < 6) {
					setError("Password must be at least 6 characters.");
					setIsLoading(false);
					return;
				}

				// Admin role validation
				if (role === "admin") {
					if (!adminCode || adminCode !== ADMIN_INVITE_CODE) {
						setError(
							"Invalid admin invite code. Please contact your administrator."
						);
						setIsLoading(false);
						return;
					}
				}

				try {
					// Sign up with Supabase Auth
					const { data, error: signUpError } = await supabase.auth.signUp({
						email: email,
						password: password,
						options: {
							emailRedirectTo: `${window.location.origin}/authenticate`,
						},
					});

					if (signUpError) {
						setError(signUpError.message);
						setIsLoading(false);
						return;
					}

					// Supabase doesn't error for signUp() against an existing
					// CONFIRMED email -- anti-enumeration by design -- it
					// returns a user object with no error and no new identity
					// instead, which looked like success here and sent no
					// actual confirmation email. An empty identities array is
					// the one reliable signal that nothing was really created.
					if (data?.user && data.user.identities?.length === 0) {
						setError("An account with this email already exists. Please sign in instead.");
						setIsSigningUp(false);
						setIsLoading(false);
						return;
					}

					// Store role information securely in Context API
					setSignupRoleData(role, adminCode, email);

					setSuccessMessage("Sign up successful! Please log in.");
					setError("");
					setFormData({
						email: "",
						password: "",
						role: "student",
						adminCode: "",
					});
					setShowAdminCode(false);
					setIsSigningUp(false);
					setIsLoading(false);
				} catch (err) {
					setError("An error occurred. Please try again.");
					setIsLoading(false);
				}
			} else {
				// Login logic
				const { email, password } = formData;

				if (!email || !password) {
					setError("Email and password are required.");
					setIsLoading(false);
					return;
				}

				try {
					const { data: lockData } = await supabase.rpc("check_login_lock", { p_email: email });
					const lock = lockData?.[0];
					if (lock?.locked) {
						setError(
							`Too many failed attempts. Try again after ${new Date(lock.retry_after).toLocaleTimeString()}.`
						);
						setIsLoading(false);
						return;
					}

					const { data, error: signInError } =
						await supabase.auth.signInWithPassword({
							email: email,
							password: password,
						});

					if (signInError) {
						const { data: failData } = await supabase.rpc("record_failed_login", { p_email: email });
						const fail = failData?.[0];
						if (fail?.locked) {
							setError(
								`Too many failed attempts. Try again after ${new Date(fail.retry_after).toLocaleTimeString()}.`
							);
						} else {
							const remaining = fail?.attempts_remaining;
							setError(
								signInError.message +
									(Number.isInteger(remaining) ? ` (${remaining} attempt${remaining === 1 ? "" : "s"} remaining before lockout)` : "")
							);
						}
						setIsLoading(false);
						return;
					}

					await supabase.rpc("reset_failed_login");

					// Check if user profile exists
					const { data: userProfile, error: profileError } = await supabase
						.from("users_profile")
						.select("role")
						.eq("id", data.user.id)
						.single();

					if (profileError && profileError.code !== "PGRST116") {
						setError("Error fetching user profile.");
						setIsLoading(false);
						return;
					}

					setSuccessMessage("Welcome back! Redirecting...");
					setError("");
					setIsLoading(false);

					// If no profile, redirect to setup-profile
					if (!userProfile) {
						router.push("/setup-profile");
						return;
					}

					// Redirect based on role
					if (isAdminRole(userProfile.role)) {
						router.push("/admin/dashboard");
					} else {
						router.push("/student/home");
					}
				} catch (err) {
					setError("An error occurred. Please try again.");
					setIsLoading(false);
				}
			}
		},
		[isSigningUp, formData, router, setSignupRoleData]
	);

	const toForgottenPage = () => {
		router.push("/authenticate/forgotpassword");
	};

	if (confirmingEmail) {
		return (
			<div className="relative min-h-screen bg-gradient-to-br from-slate-50 via-blue-50 to-indigo-100 flex items-center justify-center p-4">
				<motion.div
					initial={{ opacity: 0, scale: 0.9 }}
					animate={{ opacity: 1, scale: 1 }}
					className="bg-white/80 backdrop-blur-xl border border-white/50 rounded-3xl shadow-2xl p-10 text-center max-w-sm w-full">
					<div className="w-14 h-14 border-4 border-blue-500 border-t-transparent rounded-full animate-spin mx-auto mb-5"></div>
					<h2 className="text-xl font-bold text-gray-800 mb-1">Confirming your email…</h2>
					<p className="text-gray-600 text-sm">Just a moment while we sign you in.</p>
				</motion.div>
			</div>
		);
	}

	// Covers both "still checking whether a session already exists" (avoids
	// flashing the login form for a split second before redirecting) and
	// "a session was found, redirecting now" (the effect above owns the
	// actual router.push -- this just keeps the form hidden while it runs).
	if (authLoading || user) {
		return (
			<div className="relative min-h-screen bg-gradient-to-br from-slate-50 via-blue-50 to-indigo-100 flex items-center justify-center p-4">
				<motion.div
					initial={{ opacity: 0, scale: 0.9 }}
					animate={{ opacity: 1, scale: 1 }}
					className="bg-white/80 backdrop-blur-xl border border-white/50 rounded-3xl shadow-2xl p-10 text-center max-w-sm w-full">
					<div className="w-14 h-14 border-4 border-blue-500 border-t-transparent rounded-full animate-spin mx-auto mb-5"></div>
					<h2 className="text-xl font-bold text-gray-800 mb-1">Welcome back…</h2>
					<p className="text-gray-600 text-sm">Taking you to your dashboard.</p>
				</motion.div>
			</div>
		);
	}

	return (
		<div className="relative min-h-screen bg-gradient-to-br from-slate-50 via-blue-50 to-indigo-100">
			<LandingPage />

			<div className="fixed inset-0 z-50 flex items-center justify-center min-h-screen p-4">
				{/* Enhanced Background */}
				<div className="absolute inset-0 bg-gradient-to-br from-slate-50 via-blue-50 to-indigo-100">
					<div className="absolute top-20 left-10 w-72 h-72 bg-gradient-to-r from-blue-400/20 to-purple-400/20 rounded-full blur-3xl animate-pulse"></div>
					<div className="absolute top-40 right-20 w-96 h-96 bg-gradient-to-r from-pink-400/20 to-orange-400/20 rounded-full blur-3xl animate-pulse delay-1000"></div>
					<div className="absolute bottom-20 left-1/3 w-80 h-80 bg-gradient-to-r from-green-400/20 to-blue-400/20 rounded-full blur-3xl animate-pulse delay-2000"></div>
				</div>

				{/* Enhanced Modal */}
				<div className="relative w-full max-w-md max-h-[90vh] overflow-y-auto scrollbar-hide">
					<motion.div
						initial={{ opacity: 0, scale: 0.9, y: 20 }}
						animate={{ opacity: 1, scale: 1, y: 0 }}
						transition={{ duration: 0.5 }}
						className="bg-white/80 backdrop-blur-xl border border-white/50 rounded-3xl shadow-2xl overflow-hidden my-8 relative">
						<div className="absolute top-0 left-0 w-full h-1 bg-gradient-to-r from-blue-400 via-purple-400 to-pink-400"></div>
						<div className="absolute top-4 right-4 w-2 h-2 bg-yellow-400 rounded-full animate-ping"></div>
						<div className="absolute bottom-4 left-4 w-2 h-2 bg-green-400 rounded-full animate-ping delay-1000"></div>

						<div className="relative p-6 sm:p-8 pb-4">
							{/* Header */}
							<div className="text-center mb-8">
								<motion.div
									initial={{ scale: 0 }}
									animate={{ scale: 1 }}
									transition={{ delay: 0.2 }}
									className="w-16 h-16 bg-gradient-to-r from-blue-500 to-purple-600 rounded-2xl flex items-center justify-center mx-auto mb-4 shadow-lg">
									<Brain
										className="text-white"
										size={32}
									/>
								</motion.div>
								<h2 className="text-2xl font-bold text-gray-800 mb-2">
									{isSigningUp ? "Join SunSchool Quiz" : "Welcome Back"}
								</h2>
								<p className="text-gray-600">
									{isSigningUp
										? "Create your account to start learning"
										: "Sign in to continue your journey"}
								</p>
							</div>

							{/* Form */}
							<form
								onSubmit={handleSubmit}
								className="space-y-4">
								{/* Role Selection (Sign Up Only) */}
								{isSigningUp && (
									<motion.div
										initial={{ opacity: 0, y: 20 }}
										animate={{ opacity: 1, y: 0 }}
										transition={{ delay: 0.3 }}
										className="space-y-3">
										<label className="block text-sm font-medium text-gray-700 mb-2">
											Select Role
										</label>
										<div className="grid grid-cols-2 gap-3">
											<label className="relative cursor-pointer">
												<input
													type="radio"
													name="role"
													value="student"
													checked={formData.role === "student"}
													onChange={handleChange}
													className="sr-only"
												/>
												<div
													className={`p-4 rounded-xl border-2 transition-all ${
														formData.role === "student"
															? "border-blue-500 bg-blue-50"
															: "border-gray-200 bg-white hover:border-gray-300"
													}`}>
													<div className="flex items-center space-x-3">
														<FaGraduationCap
															className={`text-xl ${
																formData.role === "student"
																	? "text-blue-600"
																	: "text-gray-400"
															}`}
														/>
														<div>
															<div className="font-medium text-gray-900">
																Student
															</div>
															<div className="text-sm text-gray-500">
																Take quizzes and learn
															</div>
														</div>
													</div>
												</div>
											</label>
											<label className="relative cursor-pointer">
												<input
													type="radio"
													name="role"
													value="admin"
													checked={formData.role === "admin"}
													onChange={handleChange}
													className="sr-only"
												/>
												<div
													className={`p-4 rounded-xl border-2 transition-all ${
														formData.role === "admin"
															? "border-purple-500 bg-purple-50"
															: "border-gray-200 bg-white hover:border-gray-300"
													}`}>
													<div className="flex items-center space-x-3">
														<FaCrown
															className={`text-xl ${
																formData.role === "admin"
																	? "text-purple-600"
																	: "text-gray-400"
															}`}
														/>
														<div>
															<div className="font-medium text-gray-900">
																Admin
															</div>
															<div className="text-sm text-gray-500">
																Manage and monitor
															</div>
														</div>
													</div>
												</div>
											</label>
										</div>
									</motion.div>
								)}

								{/* Email Field */}
								<motion.div
									initial={{ opacity: 0, y: 20 }}
									animate={{ opacity: 1, y: 0 }}
									transition={{ delay: isSigningUp ? 0.4 : 0.3 }}
									className="relative">
									<label className="block text-sm font-medium text-gray-700 mb-2">
										Email Address
									</label>
									<div className="relative">
										<FaEnvelope className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400" />
										<input
											type="email"
											name="email"
											value={formData.email}
											onChange={handleChange}
											className="w-full pl-10 pr-4 py-3 border border-gray-300 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all"
											placeholder="Enter your email"
										/>
									</div>
								</motion.div>

								{/* Password Field */}
								<motion.div
									initial={{ opacity: 0, y: 20 }}
									animate={{ opacity: 1, y: 0 }}
									transition={{ delay: isSigningUp ? 0.5 : 0.4 }}
									className="relative">
									<label className="block text-sm font-medium text-gray-700 mb-2">
										Password
									</label>
									<div className="relative">
										<FaLock className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400" />
										<input
											type={showPassword ? "text" : "password"}
											name="password"
											value={formData.password}
											onChange={handleChange}
											className="w-full pl-10 pr-12 py-3 border border-gray-300 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all"
											placeholder="Enter your password"
										/>
										<button
											type="button"
											onClick={() => setShowPassword(!showPassword)}
											className="absolute right-3 top-1/2 transform -translate-y-1/2 text-gray-400 hover:text-gray-600">
											{showPassword ? <FaEyeSlash /> : <FaEye />}
										</button>
									</div>
								</motion.div>

								{/* Admin Code Field (Sign Up Only) */}
								{isSigningUp && showAdminCode && (
									<motion.div
										initial={{ opacity: 0, x: -20 }}
										animate={{ opacity: 1, x: 0 }}
										transition={{ duration: 0.5, delay: 0.5 }}
										className="space-y-2">
										<div className="group relative">
											<div className="flex items-center bg-gradient-to-r from-blue-50 to-purple-50 border border-blue-200/50 rounded-2xl p-4 shadow-lg hover:shadow-xl transition-all duration-300 focus-within:bg-white focus-within:border-blue-400 focus-within:shadow-xl focus-within:scale-105">
												<FaUser className="w-5 h-5 text-blue-500 mr-3 group-focus-within:text-blue-600 transition-colors" />
												<input
													type="text"
													name="adminCode"
													value={formData.adminCode}
													onChange={handleChange}
													className="flex-1 bg-transparent outline-none text-gray-800 placeholder-gray-500 text-sm font-medium"
													placeholder="Enter Admin code"
													autoComplete="off"
												/>
											</div>
										</div>
										<p className="text-xs text-gray-500 mt-1">
											Contact your administrator for the invite code
										</p>
									</motion.div>
								)}

								{/* Error Message */}
								{error && (
									<motion.div
										initial={{ opacity: 0, y: -10 }}
										animate={{ opacity: 1, y: 0 }}
										className="flex items-center space-x-2 p-3 bg-red-50 border border-red-200 rounded-xl text-red-700">
										<XCircle size={16} />
										<span className="text-sm">{error}</span>
									</motion.div>
								)}

								{/* Success Message */}
								{successMessage && (
									<motion.div
										initial={{ opacity: 0, y: -10 }}
										animate={{ opacity: 1, y: 0 }}
										className="flex items-center space-x-2 p-3 bg-green-50 border border-green-200 rounded-xl text-green-700">
										<CheckCircle size={16} />
										<span className="text-sm">{successMessage}</span>
									</motion.div>
								)}

								{/* Submit Button */}
								<motion.button
									type="submit"
									disabled={isLoading}
									whileHover={{ scale: 1.02 }}
									whileTap={{ scale: 0.98 }}
									className={`w-full py-3 px-6 rounded-xl font-medium text-white transition-all ${
										isLoading
											? "bg-gray-400 cursor-not-allowed"
											: "bg-gradient-to-r from-blue-500 to-purple-600 hover:from-blue-600 hover:to-purple-700"
									} flex items-center justify-center space-x-2`}>
									{isLoading ? (
										<>
											<div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
											<span>Processing...</span>
										</>
									) : (
										<>
											<span>{isSigningUp ? "Create Account" : "Sign In"}</span>
											<ArrowRight size={16} />
										</>
									)}
								</motion.button>
							</form>

							{/* Toggle Auth Mode */}
							<motion.div
								initial={{ opacity: 0 }}
								animate={{ opacity: 1 }}
								transition={{ delay: 0.9 }}
								className="text-center mt-6">
								<button
									onClick={() => {
										setIsSigningUp(!isSigningUp);
										setError("");
										setSuccessMessage("");
										setFormData({
											email: "",
											password: "",
											role: "student",
											adminCode: "",
										});
										setShowAdminCode(false);
									}}
									className="text-blue-600 hover:text-blue-700 font-medium transition-colors">
									{isSigningUp
										? "Already have an account? Sign In"
										: "Don't have an account? Sign Up"}
								</button>
							</motion.div>

							{/* Forgot Password Link */}
							{!isSigningUp && (
								<motion.div
									initial={{ opacity: 0 }}
									animate={{ opacity: 1 }}
									transition={{ delay: 1.0 }}
									className="text-center mt-4">
									<button
										onClick={toForgottenPage}
										className="text-gray-600 hover:text-gray-700 text-sm transition-colors">
										Forgot your password?
									</button>
								</motion.div>
							)}
						</div>
					</motion.div>
				</div>
			</div>
		</div>
	);
};

export default AuthPage;
