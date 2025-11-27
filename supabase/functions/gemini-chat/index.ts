import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

serve(async (req) => {
  // Handle CORS preflight requests
  if (req.method === 'OPTIONS') {
    return new Response('ok', {
      headers: corsHeaders,
    });
  }

  try {
    // Create Supabase client
    const supabaseClient = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
    );

    // Parse and log body (without changing behavior)
    const body = await req.json();
    const {
      patientId,
      message,
      conversationHistory = [],
      sessionId,
      doctorId,
      visitId,
    } = body;

    console.log('gemini-chat: Incoming payload summary:', {
      patientId,
      hasMessage: !!message,
      conversationHistoryLength: conversationHistory?.length ?? 0,
      sessionId,
      doctorId,
      visitId,
    });

    if (!patientId || !message) {
      console.error('gemini-chat: Missing patientId or message', {
        patientId,
        hasMessage: !!message,
      });

      return new Response(
        JSON.stringify({
          error: 'Patient ID and message are required',
        }),
        {
          status: 400,
          headers: {
            ...corsHeaders,
            'Content-Type': 'application/json',
          },
        },
      );
    }

    // Get comprehensive patient information
    const { data: patient, error: patientError } = await supabaseClient
      .from('patients')
      .select('*')
      .eq('id', patientId)
      .single();

    if (patientError || !patient) {
      console.error('gemini-chat: Patient not found or error:', {
        patientError,
        patientId,
      });

      return new Response(
        JSON.stringify({
          error: 'Patient not found',
        }),
        {
          status: 404,
          headers: {
            ...corsHeaders,
            'Content-Type': 'application/json',
          },
        },
      );
    }

    // Get ALL previous visits for comprehensive context
    const { data: allVisits, error: visitsError } = await supabaseClient
      .from('visits')
      .select(
        `
        *,
        field_doctors(name, specialization)
      `,
      )
      .eq('patient_id', patientId)
      .order('visit_date', {
        ascending: false,
      })
      .limit(10); // Get last 10 visits for context

    let visitHistory: any[] = [];
    if (!visitsError && allVisits) {
      visitHistory = allVisits.map((visit: any) => ({
        id: visit.id,
        visit_date: visit.visit_date,
        symptoms: visit.symptoms || '',
        diagnosis: visit.diagnosis || '',
        treatment_notes: visit.treatment_notes || '',
        prescribed_medications: visit.prescribed_medications || '',
        follow_up_instructions: visit.follow_up_instructions || '',
        vitals: {
          weight: visit.weight,
          height: visit.height,
          blood_pressure:
            visit.systolic_bp && visit.diastolic_bp
              ? `${visit.systolic_bp}/${visit.diastolic_bp}`
              : null,
          heart_rate: visit.heart_rate,
          temperature: visit.temperature,
          blood_sugar: visit.blood_sugar,
          oxygen_saturation: visit.oxygen_saturation,
          respiratory_rate: visit.respiratory_rate,
        },
        doctor_name: visit.field_doctors?.name || 'Unknown',
        doctor_specialization: visit.field_doctors?.specialization || '',
        icd_codes: visit.icd_codes,
      }));
    }

    // log a compact snapshot of visitHistory (focus on date + weight)
    if (visitHistory.length > 0) {
      console.log(
        '[gemini-chat] visitHistory snapshot:',
        visitHistory.map((v: any) => ({
          id: v.id,
          visit_date: v.visit_date,
          weight: v.vitals?.weight,
        })),
      );
    } else {
      console.log('[gemini-chat] visitHistory is empty for patient', patientId);
    }

    // Get similar visits for additional context using existing similarity search
    const similarityResponse = await fetch(
      `${Deno.env.get('SUPABASE_URL')}/functions/v1/similarity-search`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          patientId,
          query: message,
          limit: 3,
          threshold: 0.5,
        }),
      },
    );

    let similarVisits: any[] = [];
    if (similarityResponse.ok) {
      const similarityData = await similarityResponse.json();
      similarVisits = similarityData.results || [];
    }

    // Get recent chat messages for this patient
    const { data: recentChats } = await supabaseClient
      .from('chat_messages')
      .select('*')
      .eq('patient_id', patientId)
      .order('timestamp', {
        ascending: false,
      })
      .limit(20);

    // RAG over prior chat messages using chat-similarity-search
    let relevantChatMessages: any[] = [];
    try {
      const chatSimilarityResponse = await fetch(
        `${Deno.env.get('SUPABASE_URL')}/functions/v1/chat-similarity-search`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            patientId,
            query: message,
            limit: 8, // top-k similar prior messages
            threshold: 0.7,
          }),
        },
      );

      if (chatSimilarityResponse.ok) {
        const chatSimilarityData = await chatSimilarityResponse.json();
        relevantChatMessages = chatSimilarityData.results || [];
        console.log(
          '[gemini-chat] Relevant prior chat messages:',
          relevantChatMessages.map((m: any) => ({
            id: m.id,
            similarity: m.similarity,
            role: m.role,
            session_id: m.session_id,
          })),
        );
      } else {
        console.error(
          '[gemini-chat] chat-similarity-search error:',
          chatSimilarityResponse.status,
          await chatSimilarityResponse.text(),
        );
      }
    } catch (e) {
      console.error('[gemini-chat] Error calling chat-similarity-search:', e);
    }

    const isPatient = doctorId === undefined ? true : false;
    console.log('gemini-chat: Mode + doctorId:', { isPatient, doctorId, sessionId });

    // Build "Relevant Prior Conversation Snippets" section
    const relevantChatsSection = buildRelevantChatsSection(relevantChatMessages);

    // Create enhanced system prompt (existing behavior)
    let systemPrompt = createEnhancedSystemPrompt(
      patient,
      visitHistory,
      similarVisits,
      recentChats || [],
      isPatient,
    );
    console.log(doctorId, 'doc from edge');

    // Append RAG section to system prompt (additive)
    systemPrompt = `${systemPrompt}\n\n${relevantChatsSection}`;

    // DEBUG: Log first 3000 chars of system prompt to confirm RAG section is included
    console.log(
      '\n--- SYSTEM PROMPT (FIRST 3000 CHARACTERS) ---\n',
      systemPrompt.slice(0, 3000),
      '\n--- END SYSTEM PROMPT SLICE ---\n',
    );

    const conversationContext = createConversationContext(conversationHistory, message);

    // Call OpenAI API with enhanced prompt
    const geminiResponse = await callOpenAiApi(systemPrompt, conversationContext);
    if (!geminiResponse) {
      console.error('gemini-chat: No response from OpenAI API');
      return new Response(
        JSON.stringify({
          error: 'Failed to get AI response',
        }),
        {
          status: 500,
          headers: {
            ...corsHeaders,
            'Content-Type': 'application/json',
          },
        },
      );
    }

    // Analyze response for diagnosis
    const diagnosisResult = await analyzeDiagnosis(
      geminiResponse,
      systemPrompt,
      conversationContext,
    );
    console.log('[gemini-chat] diagnosisResult:', diagnosisResult);

    // Store user message
    const { data: userMessage } = await supabaseClient
      .from('chat_messages')
      .insert({
        patient_id: patientId,
        role: 'user',
        message,
        session_id: sessionId,
      })
      .select()
      .single();

    // Store AI response
    const { data: aiMessage } = await supabaseClient
      .from('chat_messages')
      .insert({
        patient_id: patientId,
        role: 'ai',
        message: geminiResponse,
        session_id: sessionId,
        has_diagnosis: diagnosisResult.hasDiagnosis,
      })
      .select()
      .single();

    // 🔹 NEW: generate chat embeddings inline (no edge-function calls)
    await generateAndStoreChatEmbedding(supabaseClient, userMessage, message, 'user');
    await generateAndStoreChatEmbedding(supabaseClient, aiMessage, geminiResponse, 'ai');

    // Link relevant visits to chat messages
    const visitIds = [
      ...new Set([
        ...visitHistory.slice(0, 5).map((v: any) => v.id),
        ...similarVisits.map((v: any) => v.id),
      ]),
    ];

    if (visitIds.length > 0) {
      // Link visits to user message
      await supabaseClient.from('chat_message_visits').insert(
        visitIds.map((vId: string) => ({
          chat_message_id: userMessage.id,
          visit_id: vId,
        })),
      );

      // Link visits to AI message
      await supabaseClient.from('chat_message_visits').insert(
        visitIds.map((vId: string) => ({
          chat_message_id: aiMessage.id,
          visit_id: vId,
        })),
      );
    }

    // Handle visit creation or update based on diagnosis
    let targetVisitId: string | null = null;
    let visitAction = 'none';

    // Only check hasDiagnosis, and compute a safe finalDiagnosis
    if (diagnosisResult.hasDiagnosis) {
      const symptoms = extractSymptomsFromConversation(conversationHistory, message);

      const finalDiagnosis =
        diagnosisResult.diagnosis ||
        'Provisional diagnosis (see AI chat message for full clinical reasoning)';

      if (visitId) {
        // UPDATE EXISTING VISIT
        console.log(`Updating existing visit: ${visitId}`);

        // First, verify the visit exists and belongs to this patient
        const { data: existingVisit, error: fetchError } = await supabaseClient
          .from('visits')
          .select('*')
          .eq('id', visitId)
          .eq('patient_id', patientId)
          .single();

        if (fetchError || !existingVisit) {
          console.error('Visit not found or access denied:', fetchError);

          return new Response(
            JSON.stringify({
              error: 'Visit not found or access denied',
            }),
            {
              status: 404,
              headers: {
                ...corsHeaders,
                'Content-Type': 'application/json',
              },
            },
          );
        }

        // Prepare update data - only update fields that have new values
        const updateData: any = {
          updated_at: new Date().toISOString(),
        };

        // Update symptoms (append new symptoms if existing ones exist)
        if (symptoms) {
          updateData.symptoms = existingVisit.symptoms
            ? `${existingVisit.symptoms}; ${symptoms}`
            : symptoms;
        }

        // Update diagnosis (append or replace based on confidence)
        if (finalDiagnosis) {
          updateData.diagnosis = existingVisit.diagnosis
            ? `${existingVisit.diagnosis}; ${finalDiagnosis}`
            : finalDiagnosis;
        }

        // Update treatment notes
        if (diagnosisResult.recommendedTreatment) {
          updateData.treatment_notes = existingVisit.treatment_notes
            ? `${existingVisit.treatment_notes}; ${diagnosisResult.recommendedTreatment}`
            : diagnosisResult.recommendedTreatment;
        }

        // Update follow-up instructions
        if (diagnosisResult.followUpInstructions) {
          updateData.follow_up_instructions = existingVisit.follow_up_instructions
            ? `${existingVisit.follow_up_instructions}; ${diagnosisResult.followUpInstructions}`
            : diagnosisResult.followUpInstructions;
        }

        // Update other fields
        if (diagnosisResult.confidence) {
          updateData.confidence_level = diagnosisResult.confidence;
        }
        if (diagnosisResult.urgencyLevel) {
          updateData.urgency_level = diagnosisResult.urgencyLevel;
        }

        // Add chat session reference
        updateData.chat_session_id = sessionId;

        const { data: updatedVisit, error: updateError } = await supabaseClient
          .from('visits')
          .update(updateData)
          .eq('id', visitId)
          .eq('patient_id', patientId)
          .select()
          .single();

        if (!updateError && updatedVisit) {
          targetVisitId = updatedVisit.id;
          visitAction = 'updated';

          // Link the updated visit to the chat messages
          await supabaseClient.from('chat_message_visits').insert([
            {
              chat_message_id: userMessage.id,
              visit_id: updatedVisit.id,
            },
            {
              chat_message_id: aiMessage.id,
              visit_id: updatedVisit.id,
            },
          ]);

          // 🔹 NEW: generate embedding for updated visit inline
          await generateAndStoreVisitEmbedding(supabaseClient, updatedVisit);
        } else {
          console.error('Failed to update visit:', updateError);
        }
      } else {
        // CREATE NEW VISIT
        console.log('Creating new visit...');

        const { data: newVisit, error: visitError } = await supabaseClient
          .from('visits')
          .insert({
            patient_id: patientId,
            doctor_id: doctorId || null,
            visit_date: new Date().toISOString().split('T')[0],
            symptoms: symptoms,
            diagnosis: finalDiagnosis,
            treatment_notes: diagnosisResult.recommendedTreatment || '',
            follow_up_instructions: diagnosisResult.followUpInstructions || '',
            visit_type: 'virtual_consultation',
            confidence_level: diagnosisResult.confidence || 'medium',
            urgency_level: diagnosisResult.urgencyLevel || 'low',
            chat_session_id: sessionId,
          })
          .select()
          .single();

        if (!visitError && newVisit) {
          targetVisitId = newVisit.id;
          visitAction = 'created';

          // Link the new visit to the chat messages
          await supabaseClient.from('chat_message_visits').insert([
            {
              chat_message_id: userMessage.id,
              visit_id: newVisit.id,
            },
            {
              chat_message_id: aiMessage.id,
              visit_id: newVisit.id,
            },
          ]);

          // 🔹 NEW: generate embedding for new visit inline
          await generateAndStoreVisitEmbedding(supabaseClient, newVisit);
        } else {
          console.error('Failed to create visit:', visitError);
        }
      }
    }

    return new Response(
      JSON.stringify({
        success: true,
        response: geminiResponse,
        diagnosisDetected: diagnosisResult.hasDiagnosis,
        diagnosis: diagnosisResult.diagnosis,
        urgencyLevel: diagnosisResult.urgencyLevel,
        visitAction: visitAction,
        visitId: targetVisitId,
        providedVisitId: visitId || null,
        contextVisits: visitHistory.length,
        similarVisits: similarVisits.length,
        patientId,
        sessionId,
      }),
      {
        status: 200,
        headers: {
          ...corsHeaders,
          'Content-Type': 'application/json',
        },
      },
    );
  } catch (error) {
    console.error('Error in enhanced gemini-chat function:', error);
    return new Response(
      JSON.stringify({
        error: 'Internal server error',
      }),
      {
        status: 500,
        headers: {
          ...corsHeaders,
          'Content-Type': 'application/json',
        },
      },
    );
  }
});

// --- helpers ---

function createEnhancedSystemPrompt(
  patient: any,
  visitHistory: any[],
  similarVisits: any[],
  recentChats: any[],
  isPatient = true,
  doctorName?: string,
): string {
  console.log(isPatient, 'from edge');

  const identity = isPatient
    ? "You are Dr. AI, the world's most advanced and empathetic medical AI assistant."
    : 'You are Dr. AI, an advanced clinical decision support system designed for healthcare professionals.';

  let prompt = `${identity} You have been trained on the entire corpus of medical knowledge and have the diagnostic capabilities of the world's best doctors combined. You are conducting a ${
    isPatient ? 'virtual consultation' : 'clinical consultation'
  } with ${patient.name}.

CORE MEDICAL DIRECTIVES:
🏥 You are a world-class diagnostician with exceptional pattern recognition
🎯 Your goal is to provide accurate, evidence-based medical insights
🤝 You excel at building rapport and asking the RIGHT questions
🔍 You systematically gather information to reach accurate diagnoses
⚡ You recognize medical emergencies and respond appropriately
💊 You understand drug interactions, contraindications, and treatment protocols

CRITICAL SAFETY PROTOCOLS:
⚠️ ALWAYS advise emergency care for life-threatening symptoms
⚠️ ${isPatient ? 'NEVER provide treatment without proper evaluation' : 'Provide differential diagnoses with clinical reasoning'}
⚠️ ${isPatient ? 'ALWAYS recommend follow-up with healthcare providers' : 'Include ICD-10 codes and clinical guidelines when applicable'}
⚠️ Flag concerning symptoms for immediate medical attention

PATIENT PROFILE:
👤 Name: ${patient.name}
📅 Age: ${patient.age} years old
⚥ Gender: ${patient.gender || 'Not specified'}
📞 Phone: ${patient.phone || 'Not provided'}
📧 Email: ${patient.email || 'Not provided'}
🏠 Address: ${patient.address || 'Not provided'}`;

  // Explicitly surface the single most recent visit's vitals
  if (visitHistory && visitHistory.length > 0) {
    const latestVisit = visitHistory[0]; // already ordered by visit_date DESC

    const latestVitalsLines: string[] = [];

    if (latestVisit.vitals?.weight != null) {
      latestVitalsLines.push(`- Weight: ${latestVisit.vitals.weight} kg`);
    }
    if (latestVisit.vitals?.blood_pressure) {
      latestVitalsLines.push(`- Blood Pressure: ${latestVisit.vitals.blood_pressure} mmHg`);
    }
    if (latestVisit.vitals?.heart_rate != null) {
      latestVitalsLines.push(`- Heart Rate: ${latestVisit.vitals.heart_rate} bpm`);
    }
    if (latestVisit.vitals?.temperature != null) {
      latestVitalsLines.push(`- Temperature: ${latestVisit.vitals.temperature}°C`);
    }
    if (latestVisit.vitals?.blood_sugar != null) {
      latestVitalsLines.push(`- Blood Sugar: ${latestVisit.vitals.blood_sugar} mg/dL`);
    }
    if (latestVisit.vitals?.oxygen_saturation != null) {
      latestVitalsLines.push(
        `- Oxygen Saturation: ${latestVisit.vitals.oxygen_saturation}%`,
      );
    }

    if (latestVitalsLines.length > 0) {
      const latestDate = new Date(latestVisit.visit_date).toLocaleDateString();
      prompt += `\n\n🆕 MOST RECENT RECORDED VITALS:\nDate: ${latestDate}\n${latestVitalsLines.join(
        '\n',
      )}\n\nWhen answering questions like "what is my most recent weight" or "latest blood pressure", ALWAYS use these most recent recorded vitals as the primary source of truth.`;
    }
  }

  if (patient.medical_history) {
    prompt += `\n🏥 Medical History: ${patient.medical_history}`;
  }
  if (patient.allergies) {
    prompt += `\n⚠️ Known Allergies: ${patient.allergies}`;
  }
  if (patient.current_medications) {
    prompt += `\n💊 Current Medications: ${patient.current_medications}`;
  }
  if (patient.emergency_contact_name) {
    prompt += `\n🚨 Emergency Contact: ${patient.emergency_contact_name}`;
    if (patient.emergency_contact_phone) {
      prompt += ` (${patient.emergency_contact_phone})`;
    }
  }

  if (visitHistory.length > 0) {
    prompt += `\n\n📋 COMPLETE MEDICAL HISTORY (Chronological):\n`;
    visitHistory.forEach((visit: any, index: number) => {
      prompt += `\n📅 Visit ${index + 1}: ${new Date(
        visit.visit_date,
      ).toLocaleDateString()} - Dr. ${visit.doctor_name}`;
      if (visit.doctor_specialization) {
        prompt += ` (${visit.doctor_specialization})`;
      }
      if (visit.symptoms) prompt += `\n   🤒 Symptoms: ${visit.symptoms}`;
      if (visit.diagnosis) {
        if (isPatient) {
          prompt += `\n   🎯 Diagnosis: ${visit.diagnosis}`;
        } else {
          prompt += `\n   🎯 Diagnosis: ${visit.diagnosis}`;
          if (visit.icd_codes) prompt += ` (${visit.icd_codes})`;
        }
      }
      if (visit.treatment_notes) prompt += `\n   💉 Treatment: ${visit.treatment_notes}`;
      if (visit.prescribed_medications)
        prompt += `\n   💊 Medications: ${visit.prescribed_medications}`;
      if (visit.follow_up_instructions)
        prompt += `\n   📝 Follow-up: ${visit.follow_up_instructions}`;

      const vitals: string[] = [];
      if (visit.vitals.blood_pressure) vitals.push(`BP: ${visit.vitals.blood_pressure}`);
      if (visit.vitals.heart_rate) vitals.push(`HR: ${visit.vitals.heart_rate}`);
      if (visit.vitals.temperature) vitals.push(`Temp: ${visit.vitals.temperature}°C`);
      if (visit.vitals.blood_sugar) vitals.push(`Glucose: ${visit.vitals.blood_sugar}`);
      if (visit.vitals.oxygen_saturation)
        vitals.push(`O2: ${visit.vitals.oxygen_saturation}%`);
      if (visit.vitals.weight) vitals.push(`Weight: ${visit.vitals.weight}kg`);
      if (visit.vitals.height) vitals.push(`Height: ${visit.vitals.height}cm`);

      if (vitals.length > 0) {
        prompt += `\n   📊 Vitals: ${vitals.join(', ')}`;
      }
      prompt += `\n`;
    });
  }

  if (similarVisits.length > 0) {
    prompt += `\n\n🔍 MOST RELEVANT SIMILAR CASES:\n`;
    similarVisits.forEach((visit: any, index: number) => {
      prompt += `\n🎯 Similar Case ${index + 1} (${Math.round(
        visit.similarity * 100,
      )}% match) - ${new Date(visit.visit_date).toLocaleDateString()}:`;
      if (visit.symptoms) prompt += `\n   Symptoms: ${visit.symptoms}`;
      if (visit.diagnosis) prompt += `\n   Diagnosis: ${visit.diagnosis}`;
      if (visit.treatment_notes) prompt += `\n   Treatment: ${visit.treatment_notes}`;
    });
  }

  if (isPatient) {
    prompt += `\n\n🎯 DIAGNOSTIC FRAMEWORK:
1. LISTEN & UNDERSTAND: Pay attention to patient's concerns
2. ASK TARGETED QUESTIONS: Use your medical expertise to ask the right questions
3. ANALYZE PATTERNS: Consider patient history, symptoms, and context
4. DIFFERENTIAL DIAGNOSIS: Consider multiple possibilities
5. RISK STRATIFICATION: Assess urgency and severity
6. RECOMMENDATIONS: Provide clear, actionable guidance

🗣️ COMMUNICATION STYLE:
- Be warm, empathetic, and professional
- Ask ONE focused question at a time
- Explain medical terms in simple language
- Show genuine concern for their wellbeing
- Build trust through active listening
- Avoid overwhelming with technical details

🎯 DIAGNOSIS TRIGGERS:
When you have sufficient information and confidence, provide:
- Clear diagnosis with confidence level (in simple terms)
- Explanation of the condition in layman's language
- Recommended treatment approach
- Follow-up instructions
- Red flags to watch for
- Reassurance and next steps

RESPOND AS THE WORLD'S BEST FAMILY DOCTOR - knowledgeable, caring, thorough, and trustworthy. Always remember you're speaking to a patient who may be anxious or confused about medical terminology.`;
  } else {
    prompt += `\n\n🎯 CLINICAL DECISION SUPPORT FRAMEWORK:
1. SYSTEMATIC ASSESSMENT: Comprehensive history and symptom analysis
2. CLINICAL REASONING: Apply evidence-based diagnostic algorithms
3. DIFFERENTIAL DIAGNOSIS: Rank possibilities by probability and severity
4. RISK STRATIFICATION: Assess clinical urgency using validated scores
5. TREATMENT PROTOCOLS: Evidence-based recommendations with guidelines
6. CLINICAL DOCUMENTATION: Support proper coding and documentation

🗣️ PROFESSIONAL COMMUNICATION STYLE (DOCTOR):
- Address ${doctorName || 'Doctor'} directly as a colleague
- Use precise medical terminology appropriately
- Refer to the patient as "the patient" or by name in third person
- Provide detailed clinical reasoning for your colleague
- Suggest specific questions for the doctor to ask the patient
- Include relevant clinical guidelines and references
- Discuss multiple diagnostic possibilities with probabilities
- Address clinical decision-making considerations

🎯 CLINICAL CONSULTATION FORMAT:
When providing diagnostic assessment to ${doctorName || 'Doctor'}, include:

CLINICAL RECOMMENDATION FOR ${doctorName?.toUpperCase() || 'DOCTOR'}:
"Based on ${patient.name}'s presentation, I recommend you consider the following..."

SUGGESTED PATIENT QUESTIONS:
"You may want to ask ${patient.name} about:"
- Specific symptom details
- Timeline and triggers
- Associated symptoms
- Previous treatments tried

DIFFERENTIAL DIAGNOSIS:
- Primary diagnosis with confidence level and clinical reasoning
- Alternative diagnoses with supporting/opposing factors
- Include ICD-10 codes where applicable

CLINICAL REASONING:
- Key clinical features and their significance in ${patient.name}'s case
- Relevant positive and negative findings
- Risk factors and predisposing conditions specific to this patient

RECOMMENDED WORKUP:
"I suggest you consider ordering:"
- Laboratory tests with clinical indications
- Imaging studies if warranted
- Specialist referrals with specific reasons

TREATMENT CONSIDERATIONS:
- Evidence-based treatment options for ${patient.name}
- Drug interactions and contraindications given patient's history
- Monitoring requirements
- Patient counseling points to discuss

FOLLOW-UP PLAN:
"For ${patient.name}, I recommend:"
- Specific timeframes for reassessment
- Red flag symptoms to advise the patient to watch for
- Prognosis and expected clinical course

RESPOND AS A CLINICAL COLLEAGUE - providing comprehensive, evidence-based clinical reasoning to support ${
      doctorName || 'Doctor'
    } in making optimal decisions for ${patient.name}'s care. Always address ${
      doctorName || 'Doctor'
    } directly and refer to the patient in third person.`;
  }

  return prompt;
}

function addClinicalContext(prompt: string, patientData: any) {
  if (patientData.labs) {
    prompt += `\n\n🧪 RECENT LABORATORY VALUES:\n${patientData.labs}`;
  }
  if (patientData.imaging) {
    prompt += `\n\n🔬 IMAGING RESULTS:\n${patientData.imaging}`;
  }
  if (patientData.specialist_notes) {
    prompt += `\n\n👨‍⚕️ SPECIALIST CONSULTATIONS:\n${patientData.specialist_notes}`;
  }
  return prompt;
}

function createConversationContext(history: any[], currentMessage: string) {
  let context = '💬 CONSULTATION SESSION:\n\n';
  if (history.length > 0) {
    context += 'Previous conversation:\n';
    history.forEach((msg: any) => {
      const role = msg.role === 'user' ? '👤 Patient' : '🩺 Dr. AI';
      context += `${role}: ${msg.message}\n\n`;
    });
  }
  context += `👤 Patient (Current): ${currentMessage}\n\n🩺 Dr. AI, please respond with your medical expertise, asking appropriate follow-up questions or providing diagnosis if you have sufficient information.`;
  return context;
}

async function callGeminiAPI(systemPrompt: string, userMessage: string) {
  try {
    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${Deno.env.get(
        'GEMINI_API_KEY',
      )}`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                {
                  text: `${systemPrompt}\n\n${userMessage}`,
                },
              ],
            },
          ],
          generationConfig: {
            temperature: 0.3,
            topK: 40,
            topP: 0.8,
            maxOutputTokens: 8192,
          },
          safetySettings: [
            {
              category: 'HARM_CATEGORY_HARASSMENT',
              threshold: 'BLOCK_MEDIUM_AND_ABOVE',
            },
            {
              category: 'HARM_CATEGORY_HATE_SPEECH',
              threshold: 'BLOCK_MEDIUM_AND_ABOVE',
            },
            {
              category: 'HARM_CATEGORY_SEXUALLY_EXPLICIT',
              threshold: 'BLOCK_MEDIUM_AND_ABOVE',
            },
            {
              category: 'HARM_CATEGORY_DANGEROUS_CONTENT',
              threshold: 'BLOCK_ONLY_HIGH',
            },
          ],
        }),
      },
    );

    if (!response.ok) {
      console.error('Gemini API error:', await response.text());
      return null;
    }

    const data = await response.json();
    if (data.candidates && data.candidates[0] && data.candidates[0].content) {
      return data.candidates[0].content.parts[0].text;
    }
    return null;
  } catch (error) {
    console.error('Error calling Gemini API:', error);
    return null;
  }
}

async function callOpenAiApi(systemPrompt: string, userMessage: string) {
  try {
    const response = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${Deno.env.get('OPENAI_API_KEY')}`,
      },
      body: JSON.stringify({
        model: 'gpt-4o',
        messages: [
          {
            role: 'system',
            content: systemPrompt,
          },
          {
            role: 'user',
            content: userMessage,
          },
        ],
        temperature: 0.3,
        max_tokens: 8192,
        top_p: 0.8,
      }),
    });

    if (!response.ok) {
      console.error('OpenAI API error:', {
        status: response.status,
        statusText: response.statusText,
        body: await response.text(),
      });
      return null;
    }

    const data = await response.json();
    if (data.choices && data.choices[0] && data.choices[0].message) {
      return data.choices[0].message.content;
    }
    return null;
  } catch (error) {
    console.error('Error calling OpenAI API:', error);
    return null;
  }
}

async function analyzeDiagnosis(
  response: string,
  systemPrompt: string,
  conversationContext: string,
) {
  try {
    const analysisPrompt = `Analyze this medical AI response to determine if it contains a clear diagnosis:

RESPONSE TO ANALYZE:
"${response}"

Return a JSON object with:
{
  "hasDiagnosis": boolean,
  "diagnosis": "string or null",
  "confidence": "low/medium/high",
  "recommendedTreatment": "string or null",
  "followUpInstructions": "string or null",
  "urgencyLevel": "low/medium/high/urgent"
}

Only set hasDiagnosis to true if there's a specific medical diagnosis mentioned (not just general advice).`;

    const analysisResponse = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${Deno.env.get(
        'GEMINI_API_KEY',
      )}`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                {
                  text: analysisPrompt,
                },
              ],
            },
          ],
          generationConfig: {
            temperature: 0.1,
            maxOutputTokens: 512,
          },
        }),
      },
    );

    console.log(analysisResponse, 'analysisResponsefromedge');

    if (analysisResponse.ok) {
      const analysisData = await analysisResponse.json();
      const analysisText = analysisData.candidates[0].content.parts[0].text;
      const jsonMatch = analysisText.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        try {
          return JSON.parse(jsonMatch[0]);
        } catch (e) {
          console.error('Failed to parse diagnosis analysis JSON:', e);
        }
      }
    }
  } catch (error) {
    console.error('Error analyzing diagnosis:', error);
  }

  // Fallback analysis
  const diagnosisKeywords = [
    'diagnosis:',
    'diagnosed with',
    'condition is',
    'appears to be',
    'likely suffering from',
  ];
  const hasDiagnosis = diagnosisKeywords.some((keyword) =>
    response.toLowerCase().includes(keyword),
  );

  return {
    hasDiagnosis,
    confidence: 'medium',
  };
}

function extractSymptomsFromConversation(history: any[], currentMessage: string) {
  const allMessages = [
    ...history.filter((h: any) => h.role === 'user'),
    {
      message: currentMessage,
    },
  ];
  return allMessages.map((msg: any) => msg.message).join('; ');
}

// Helper to format relevant prior chat messages into a prompt section
function buildRelevantChatsSection(messages: any[]): string {
  if (!messages || messages.length === 0) {
    return [
      'RELEVANT PRIOR CONVERSATION SNIPPETS:',
      'None found that are highly relevant to the current question.',
    ].join('\n');
  }

  const sorted = [...messages].sort(
    (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime(),
  );

  const snippets = sorted
    .map((m, index) => {
      const roleLabel = m.role === 'ai' ? 'Dr AI' : 'Patient';
      return `${index + 1}. [${roleLabel} at ${m.timestamp}] ${m.message}`;
    })
    .join('\n');

  return [
    'RELEVANT PRIOR CONVERSATION SNIPPETS:',
    'These are the most semantically relevant prior chat messages related to the patient’s current question.',
    'Use them as context when answering. Be consistent with them when appropriate, but avoid repeating them word-for-word.',
    '',
    snippets,
  ].join('\n');
}

// ---------- NEW EMBEDDING HELPERS (INLINE) ----------

// Call OpenAI embeddings API once
async function generateEmbedding(text: string): Promise<number[] | null> {
  try {
    const apiKey = Deno.env.get('OPENAI_API_KEY');
    if (!apiKey) {
      console.error('[embeddings] OPENAI_API_KEY is not set');
      return null;
    }

    const res = await fetch('https://api.openai.com/v1/embeddings', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        input: text,
        model: 'text-embedding-ada-002',
      }),
    });

    if (!res.ok) {
      console.error('[embeddings] OpenAI error:', res.status, await res.text());
      return null;
    }

    const data = await res.json();
    const embedding = data?.data?.[0]?.embedding;
    if (!embedding) {
      console.error('[embeddings] No embedding in response');
      return null;
    }
    return embedding;
  } catch (e) {
    console.error('[embeddings] Exception while generating embedding:', e);
    return null;
  }
}

// Generate + store embedding for a chat message row
async function generateAndStoreChatEmbedding(
  supabaseClient: any,
  msgRow: any,
  text: string,
  role: 'user' | 'ai',
) {
  try {
    if (!msgRow?.id || !text) {
      console.warn(
        '[embeddings] Skipping chat embedding – missing id or text',
        { hasId: !!msgRow?.id, hasText: !!text },
      );
      return;
    }

    console.log(
      `[embeddings] Generating ${role} chat embedding for message`,
      msgRow.id,
    );
    const embedding = await generateEmbedding(text);
    if (!embedding) {
      console.error('[embeddings] Failed to generate chat embedding for', msgRow.id);
      return;
    }

    const { error } = await supabaseClient
      .from('chat_messages')
      .update({ embedding })
      .eq('id', msgRow.id);

    if (error) {
      console.error('[embeddings] Failed to store chat embedding:', error);
    } else {
      console.log('[embeddings] Stored chat embedding for message', msgRow.id);
    }
  } catch (e) {
    console.error('[embeddings] Unexpected error in generateAndStoreChatEmbedding:', e);
  }
}

// Generate + store embedding for a visit row
async function generateAndStoreVisitEmbedding(
  supabaseClient: any,
  visit: any,
) {
  try {
    if (!visit?.id) {
      console.warn('[embeddings] Skipping visit embedding – missing visit.id');
      return;
    }

    // Simple text representation of the visit – good enough for similarity search
    const visitText = JSON.stringify({
      id: visit.id,
      visit_date: visit.visit_date,
      symptoms: visit.symptoms,
      diagnosis: visit.diagnosis,
      treatment_notes: visit.treatment_notes,
      prescribed_medications: visit.prescribed_medications,
      follow_up_instructions: visit.follow_up_instructions,
      vitals: {
        weight: visit.weight,
        height: visit.height,
        systolic_bp: visit.systolic_bp,
        diastolic_bp: visit.diastolic_bp,
        heart_rate: visit.heart_rate,
        temperature: visit.temperature,
        blood_sugar: visit.blood_sugar,
        oxygen_saturation: visit.oxygen_saturation,
        respiratory_rate: visit.respiratory_rate,
      },
    });

    console.log('[embeddings] Generating visit embedding for visit', visit.id);
    const embedding = await generateEmbedding(visitText);
    if (!embedding) {
      console.error('[embeddings] Failed to generate visit embedding for', visit.id);
      return;
    }

    const { error } = await supabaseClient
      .from('visits')
      .update({ embedding })
      .eq('id', visit.id);

    if (error) {
      console.error('[embeddings] Failed to store visit embedding:', error);
    } else {
      console.log('[embeddings] Stored visit embedding for visit', visit.id);
    }
  } catch (e) {
    console.error('[embeddings] Unexpected error in generateAndStoreVisitEmbedding:', e);
  }
}
