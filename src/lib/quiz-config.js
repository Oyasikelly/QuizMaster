// Quiz Configuration for Real Quiz Period
export const QUIZ_CONFIG = {
	// Practice Mode Settings (Flexible)
	PRACTICE: {
		time: 30, // Default practice time
		questions: 20, // Default practice questions
	},
};

// Get quiz settings from database
export const getQuizSettingsFromDB = async (supabase) => {
	try {
		// Province-scoped (20240101000037): returns whichever row actually
		// applies to the signed-in viewer's own org, or its nearest
		// ancestor -- never another province's unrelated settings.
		const { data: rows, error } = await supabase.rpc("my_effective_quiz_settings");

		if (error) throw error;
		const data = rows?.[0];
		if (!data) throw new Error("No quiz settings found for this org or its ancestors.");

		const settings = {
			REAL_QUIZ: {
				time: data.time || 60,
				questions: data.questions || 100,
				startTime: data.start_time,
				endTime: data.end_time,
				isActive: data.is_active || false,
				isForcedRegional: data.force_override || false,
			},
			PRACTICE: {
				time: 30,
				questions: 20,
				enabled: data.practice_mode || false, // New field for practice mode control
			},
		};

		return settings;
	} catch (error) {
		console.error("Error loading quiz settings:", error);
		// Return default settings if database is not available
		return {
			REAL_QUIZ: {
				time: 60,
				questions: 100,
				startTime: "2024-01-15T20:00:00Z",
				endTime: "2024-01-15T21:00:00Z",
				isActive: false,
			},
			PRACTICE: {
				time: 30,
				questions: 20,
				enabled: false, // Default to false (strict quiz mode)
			},
		};
	}
};

// Check if real quiz is currently active
export const isRealQuizActive = async (supabase) => {
	try {
		const settings = await getQuizSettingsFromDB(supabase);
		if (!settings.REAL_QUIZ.isActive) return false;

		const now = new Date();
		const startTime = new Date(settings.REAL_QUIZ.startTime);
		const endTime = new Date(settings.REAL_QUIZ.endTime);

		return now >= startTime && now <= endTime;
	} catch (error) {
		console.error("Error checking quiz status:", error);
		return false;
	}
};

// Whether the currently-active real quiz window is a forced regional
// event (20240101000040) -- true only while BOTH is_active and
// force_override are set on the settings row actually in effect, and
// the current time falls within its window. Call sites that need to
// know which question bank to use should also check isRealQuizActive
// first; a forced row with is_active off is not currently running.
export const isForcedRegionalQuizActive = async (supabase) => {
	try {
		const settings = await getQuizSettingsFromDB(supabase);
		if (!settings.REAL_QUIZ.isActive || !settings.REAL_QUIZ.isForcedRegional) return false;

		const now = new Date();
		const startTime = new Date(settings.REAL_QUIZ.startTime);
		const endTime = new Date(settings.REAL_QUIZ.endTime);

		return now >= startTime && now <= endTime;
	} catch (error) {
		console.error("Error checking regional quiz status:", error);
		return false;
	}
};

// Check if practice mode is enabled
export const isPracticeModeEnabled = async (supabase) => {
	try {
		console.log("🔍 Checking if practice mode is enabled...");
		const settings = await getQuizSettingsFromDB(supabase);

		console.log("🎯 Practice mode setting:", settings.PRACTICE.enabled);
		return settings.PRACTICE.enabled;
	} catch (error) {
		console.error("Error checking practice mode:", error);
		return false; // Default to false (strict quiz mode)
	}
};

// Check if user has already taken the real quiz
export const hasUserTakenRealQuiz = async (supabase, userId) => {
	try {
		const settings = await getQuizSettingsFromDB(supabase);
		console.log(typeof settings.REAL_QUIZ.startTime);
		console.log(userId);
		const { data, error } = await supabase
			.from("quiz_results")
			.select("timestamp")
			.eq("student_id", userId)
			.gte("timestamp", new Date(settings.REAL_QUIZ.startTime).toISOString())
			.lte("timestamp", new Date(settings.REAL_QUIZ.endTime).toISOString())
			.limit(1);

		if (error) {
			console.error("Error checking quiz history:", error);
			return false;
		}
		console.log(data);
		const response = data && data.length > 0;
		console.log(response);
		return response;
	} catch (error) {
		console.error("Error checking quiz history:", error);
		return false;
	}
};

// Get quiz settings based on current state
export const getQuizSettings = async (supabase, isRealQuiz) => {
	try {
		const settings = await getQuizSettingsFromDB(supabase);
		if (isRealQuiz) {
			return {
				time: settings.REAL_QUIZ.time,
				questions: settings.REAL_QUIZ.questions,
				isRealQuiz: true,
			};
		} else {
			return {
				time: settings.PRACTICE.time,
				questions: settings.PRACTICE.questions,
				isRealQuiz: false,
			};
		}
	} catch (error) {
		console.error("Error getting quiz settings:", error);
		return {
			time: 30,
			questions: 20,
			isRealQuiz: false,
		};
	}
};
