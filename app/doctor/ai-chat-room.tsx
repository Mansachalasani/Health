import React, { useState, useEffect, useRef } from 'react'
import {
  View,
  StyleSheet,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
  TouchableOpacity,
} from 'react-native'
import { Text, ActivityIndicator } from 'react-native-paper'
import { MaterialIcons } from '@expo/vector-icons'
import { SafeAreaView } from 'react-native'
import { useLocalSearchParams, useRouter } from 'expo-router'
import { useAuth } from '../../contexts/AuthContext'
import { supabase, FieldDoctor, ChatMessage } from '../../lib/supabase'
import CleanTextInput from '~/components/input/cleanTextInput'
import { showToast } from '~/utils/toast'

interface VitalData {
  weight?: number
  height?: number
  systolic_bp?: number
  diastolic_bp?: number
  heart_rate?: number
  temperature?: number
  blood_sugar?: number
  oxygen_saturation?: number
  respiratory_rate?: number
  symptoms?: string
  observations?: string
  patient_name?: string
  patient_age?: number
  patient_gender?: string
  patient_id?: string
  visitId?: string
}

interface ChatBubbleProps {
  message: ChatMessage
  isUser: boolean
}

const ChatBubble: React.FC<ChatBubbleProps> = ({ message, isUser }) => {
  const formatTime = (timestamp: string) => {
    return new Date(timestamp).toLocaleTimeString('en-US', {
      hour: '2-digit',
      minute: '2-digit',
    })
  }

  return (
    <View
      style={[styles.messageContainer, isUser ? styles.userMessage : styles.aiMessage]}
    >
      <View style={[styles.messageBubble, isUser ? styles.userBubble : styles.aiBubble]}>
        <Text style={[styles.messageText, isUser ? styles.userText : styles.aiText]}>
          {message.message}
        </Text>
        <Text style={[styles.messageTime, isUser ? styles.userTime : styles.aiTime]}>
          {formatTime(message.timestamp)}
        </Text>
      </View>
    </View>
  )
}

const DoctorAIChatRoomScreen: React.FC = () => {
  const { userProfile } = useAuth()
  const router = useRouter()
  const params = useLocalSearchParams<{ vitals?: string }>()
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [freeAI, setFreeAI] = useState(false)
  const [inputText, setInputText] = useState('')
  const [loading, setLoading] = useState(false)
  const [initialLoading, setInitialLoading] = useState(true)
  const [vitalData, setVitalData] = useState<VitalData | null>(null)
  const [currentSessionId, setCurrentSessionId] = useState<string>('')
  const scrollViewRef = useRef<ScrollView>(null)

  const doctor = userProfile as FieldDoctor
  const chatSessionId = useLocalSearchParams().sessionId as string

  // Generate a unique session ID for doctor-patient consultation
  const generateSessionId = (patientId?: string): string => {
    const timestamp = Date.now()
    const randomPart = Math.random().toString(36).substring(2, 15)
    const pid = patientId || 'unknown'
    return `doctor_session_${doctor?.id}_${pid}_${timestamp}_${randomPart}`
  }

  // Helper: detect the hidden auto-context message we DON'T want to show in UI
  const isHiddenSystemContextMessage = (msg: ChatMessage) =>
    msg.role === 'user' &&
    typeof msg.message === 'string' &&
    msg.message.startsWith(
      "Hello! I'm providing you with patient information for record review:",
    )

  const filterVisibleMessages = (msgs: ChatMessage[]) =>
    (msgs || []).filter((m) => !isHiddenSystemContextMessage(m))

  useEffect(() => {
    if (chatSessionId) {

      loadChatHistory(chatSessionId).then(() => {
        setCurrentSessionId(chatSessionId)
        setInitialLoading(false)
      })
    } else {
      initializeChat()
    }
  }, [])

  useEffect(() => {
    if (messages.length > 0) {
      scrollToBottom()
    }
  }, [messages])

  useEffect(() => {
    const id = vitalData?.patient_id
    if (!id || vitalData?.patient_name) return
    let active = true
    supabase.from('patients').select('name').eq('id', id).single().then(({ data }) => {
      if (active && data?.name) setVitalData(v => v?.patient_id === id ? { ...v, patient_name: data.name } : v)
    })
    return () => { active = false }
  }, [vitalData?.patient_id, vitalData?.patient_name])

  const initializeChat = async () => {
    try {
      // Parse vital data from params if provided
      let vitals: VitalData | null = null

      if (params.vitals) {
        vitals = JSON.parse(decodeURIComponent(params.vitals))
        if (!vitals) throw new Error("Missing visit information")


        // If we have a visitId but no patient_id, fetch the visit to populate it
        if (vitals.visitId && !vitals.patient_id) {


          const { data: visit, error: visitError } = await supabase
            .from('visits')
            .select(
              `
              id,
              patient_id,
              weight,
              height,
              systolic_bp,
              diastolic_bp,
              heart_rate,
              temperature,
              blood_sugar,
              oxygen_saturation,
              respiratory_rate,
              symptoms
            `,
            )
            .eq('id', vitals.visitId)
            .single()

          if (visitError) {
            console.error(
              '[Doctor AI] initializeChat: error fetching visit to populate vitals:',
              visitError,
            )
          } else if (visit) {


            vitals = {
              ...vitals,
              patient_id: vitals.patient_id ?? visit.patient_id,
              weight: vitals.weight ?? visit.weight,
              height: vitals.height ?? visit.height,
              systolic_bp: vitals.systolic_bp ?? visit.systolic_bp,
              diastolic_bp: vitals.diastolic_bp ?? visit.diastolic_bp,
              heart_rate: vitals.heart_rate ?? visit.heart_rate,
              temperature: vitals.temperature ?? visit.temperature,
              blood_sugar: vitals.blood_sugar ?? visit.blood_sugar,
              oxygen_saturation:
                vitals.oxygen_saturation ?? visit.oxygen_saturation,
              respiratory_rate:
                vitals.respiratory_rate ?? visit.respiratory_rate,
              symptoms: vitals.symptoms ?? visit.symptoms,
            }
          }
        }

        setVitalData(vitals)
      }

      // Generate session ID when component mounts
      const sessionId = generateSessionId(vitals?.patient_id)



      const { error } = await supabase
        .from('visits')
        .update({ chat_session_id: sessionId })
        .eq('id', vitals?.visitId)

      if (error) {
        console.error(
          '[Doctor AI] Error updating visit with chat_session_id in initializeChat:',
          error,
        )
      }

      setCurrentSessionId(sessionId)


      // ⭐ IMPORTANT CHANGE:
      // Do NOT auto-send vitals/context to the AI.
      // Just leave messages empty so the welcome + quick buttons UI shows,
      // and the first AI call only happens when the doctor actually asks something.
      if (!vitals) {
        // If there are no vitals at all, keep the original welcome bubble
        const welcomeMessage: ChatMessage = {
          id: 'welcome',
          patient_id: '',
          session_id: sessionId,
          role: 'ai',
          message: `Hello Dr. ${doctor?.name}! I'm your AI record assistant. Please provide patient information and vital signs for record review.`,
          timestamp: new Date().toISOString(),
        }
        setMessages([welcomeMessage])
      } else {
        // With vitals: show the empty welcome screen + quick question chips
        setMessages([])
      }
    } catch (error) {
      console.error('Error initializing doctor chat:', error)
      showToast.error('Failed to initialize AI chat room')
    } finally {
      setInitialLoading(false)
    }
  }

  const loadChatHistory = async (sessionId?: string) => {

    const targetSessionId = sessionId || currentSessionId
    if (!targetSessionId) return

    try {
      const { data, error } = await supabase
        .from('chat_messages')
        .select('*')
        .eq('session_id', targetSessionId)
        .order('timestamp', { ascending: true })

      if (error) {
        console.error('Error loading doctor chat history:', error)
      } else {
        const visible = filterVisibleMessages(data || [])
        if(visible.length && !vitalData)setVitalData({patient_id:visible[0].patient_id})
        setMessages(visible)

      }
    } catch (error) {
      console.error('Error loading doctor chat history:', error)
    }
  }

  const scrollToBottom = () => {
    setTimeout(() => {
      scrollViewRef.current?.scrollToEnd({ animated: true })
    }, 100)
  }

  const sendMessage = async () => {
    if (!inputText.trim() || !doctor || loading) return

    const userMessage = inputText.trim()
    setInputText('')
    setLoading(true)

    try {
      const tempUserMessage: ChatMessage = {
        id: `temp-${Date.now()}`,
        patient_id: vitalData?.patient_id || '',
        session_id: currentSessionId,
        role: 'user',
        message: userMessage,
        timestamp: new Date().toISOString(),
      }
      setMessages((prev) => [...prev, tempUserMessage])

      if (!vitalData?.patient_id) {
        console.error('[Doctor AI] sendMessage: Missing vitalData.patient_id', {
          vitalData,
          currentSessionId,
        })
        showToast.error(
          'Missing patient ID for this session. Please start the AI chat from a patient visit.',
        )
        setMessages((prev) => prev.filter((msg) => !msg.id.startsWith('temp-')))
        setLoading(false)
        return
      }

      const response = await fetch(
        '/api/chat',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${(await supabase.auth.getSession()).data.session?.access_token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            patientId: vitalData.patient_id || null,
            message: userMessage,
            freeAI,
            visitId: vitalData.visitId,
            sessionId: currentSessionId,
          }),
        },
      )

      if (!response.ok) {
        let errorText = ''
        try {
          errorText = await response.text()
        } catch (e) {
          console.error('[Doctor AI] Failed to read error response text (sendMessage):', e)
        }

        console.error('[Doctor AI] chat sendMessage error:', {
          status: response.status,
          statusText: response.statusText,
          body: errorText,
        })

        throw new Error('Failed to get AI response')
      }

      const data = await response.json()


      if (!data.success) throw new Error('Chat was not saved')
      await loadChatHistory(currentSessionId)
      setLoading(false)
    } catch (error) {
      console.error('Error sending doctor message:', error)
      showToast.error('Failed to send message. Please try again.')

      setMessages((prev) => prev.filter((msg) => !msg.id.startsWith('temp-')))
      setLoading(false)
    }
  }

  const handleSubmit = () => {
    if (!loading && inputText.trim()) {
      sendMessage()
    }
  }

  const startNewSession = () => {
    const newSessionId = generateSessionId(vitalData?.patient_id)
    setCurrentSessionId(newSessionId)
    setMessages([])
    showToast.success('New Session', 'Started a new record review session!')

  }

  const renderVitalChips = () => {
    if (!vitalData) return null

    const vitals = []

    if (vitalData.systolic_bp && vitalData.diastolic_bp) {
      const isHigh = vitalData.systolic_bp > 140 || vitalData.diastolic_bp > 90
      vitals.push({
        label: `BP: ${vitalData.systolic_bp}/${vitalData.diastolic_bp}`,
        alert: isHigh,
      })
    }

    if (vitalData.temperature) {
      const isHigh = vitalData.temperature > 37.5
      vitals.push({
        label: `Temp: ${vitalData.temperature}°C`,
        alert: isHigh,
      })
    }

    if (vitalData.heart_rate) {
      const isAbnormal = vitalData.heart_rate > 100 || vitalData.heart_rate < 60
      vitals.push({
        label: `HR: ${vitalData.heart_rate}`,
        alert: isAbnormal,
      })
    }

    if (vitalData.oxygen_saturation) {
      const isLow = vitalData.oxygen_saturation < 95
      vitals.push({
        label: `O₂: ${vitalData.oxygen_saturation}%`,
        alert: isLow,
      })
    }

    return vitals.length > 0 ? (
      <View style={styles.vitalChipsContainer}>
        <View style={styles.patientInfo}>
          <MaterialIcons name="person" size={16} />
          <Text style={styles.patientName}>
            {vitalData.patient_name || 'Unknown Patient'}
          </Text>
        </View>
        <View style={styles.vitalChips}>
          {vitals.map((vital, idx) => (
            <View key={idx} style={[styles.vitalChip, vital.alert && styles.alertChip]}>
              <Text style={[styles.vitalText, vital.alert && styles.alertText]}>
                {vital.label}
              </Text>
            </View>
          ))}
        </View>
      </View>
    ) : null
  }

  // Quick question buttons (doctor version)
  const suggestedQuestions = [
    'Summarize the latest visit',
    'What follow-up instructions were recorded?',
    'Show recent blood pressure and heart rate readings',
    'Which medications are in the visit notes?',
  ]

  if (initialLoading) {
    return (
      <SafeAreaView style={styles.container}>
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" />
          <Text style={styles.loadingText}>Initializing diagnostic session...</Text>
        </View>
      </SafeAreaView>
    )
  }

  return (
    <SafeAreaView style={styles.container}>
      <KeyboardAvoidingView
        style={styles.keyboardAvoidingView}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        {/* Header */}
        <View style={styles.header}>
          <TouchableOpacity style={styles.backButton} onPress={() => router.back()}>
            <MaterialIcons name="arrow-back" size={24} color="#333333" />
          </TouchableOpacity>
          <View style={styles.headerContent}>
            <MaterialIcons name="psychology" size={24} />
            <Text style={styles.headerText}>AI Clinical Assistant</Text>
          </View>
          <TouchableOpacity style={styles.newSessionButton} onPress={startNewSession}>
            <MaterialIcons name="add" size={24} />
          </TouchableOpacity>
        </View>

        {/* Vital Signs Chips */}
        {renderVitalChips()}

        {/* Messages */}
        <ScrollView
          ref={scrollViewRef}
          style={styles.messagesContainer}
          contentContainerStyle={styles.messagesContent}
          showsVerticalScrollIndicator={false}
        >
          {messages.length === 0 && !loading ? (
            <View style={styles.welcomeContainer}>
              <View style={styles.welcomeIcon}>
                <MaterialIcons name="psychology" size={48} />
              </View>
              <Text style={styles.welcomeText}>AI Clinical Assistant Ready</Text>
              <Text style={styles.welcomeSubText}>
                Ask about symptoms, possible causes or next steps. Verify clinical decisions independently.
              </Text>

              <View style={styles.suggestedContainer}>
                <Text style={styles.suggestedTitle}>Quick questions:</Text>
                <View style={styles.suggestedGrid}>
                  {suggestedQuestions.map((question, index) => (
                    <TouchableOpacity
                      key={index}
                      style={styles.suggestedChip}
                      onPress={() => setInputText(question)}
                    >
                      <Text style={styles.suggestedText}>{question}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </View>
            </View>
          ) : messages.length === 0 && loading ? (
            <View style={styles.initialLoadingContainer}>
              <ActivityIndicator size="large" />
              <Text style={styles.initialLoadingText}>Sending patient data to AI...</Text>
            </View>
          ) : (
            messages.map((message) => (
              <ChatBubble
                key={message.id}
                message={message}
                isUser={message.role === 'user'}
              />
            ))
          )}

          {loading && (
            <View style={styles.loadingMessage}>
              <View style={styles.typingBubble}>
                <ActivityIndicator size="small" />
                <Text style={styles.typingText}>AI is analyzing patient data...</Text>
              </View>
            </View>
          )}
        </ScrollView>

        {/* Input Area */}
              <TouchableOpacity accessibilityRole="switch" accessibilityState={{checked: freeAI}} onPress={() => setFreeAI(!freeAI)} style={{padding: 10}}>
                <Text style={{color: "#155789", fontWeight: "600"}}>OpenRouter Free · {freeAI ? "On" : "Off"} · Tap to switch</Text>
                <Text style={{fontSize: 12}}>Shares this question, recent chat and symptom categories with external AI. Fictional cases only.</Text>
              </TouchableOpacity>
        <View style={styles.inputContainer}>
          <View style={styles.inputRow}>
            <CleanTextInput
              label=""
              value={inputText}
              onChangeText={setInputText}
              placeholder="Ask a clinical question…"
              multiline
              numberOfLines={3}
              style={styles.textInput}
              onSubmitEditing={handleSubmit}
              blurOnSubmit={false}
              returnKeyType="send"
            />
            <TouchableOpacity
              accessibilityLabel="Send message"
              onPress={sendMessage}
              disabled={!inputText.trim() || loading}
              style={[
                styles.sendButton,
                (!inputText.trim() || loading) && styles.sendButtonDisabled,
              ]}
            >
              <MaterialIcons
                name="send"
                size={24}
                color={!inputText.trim() || loading ? '#CCCCCC' : '#FFFFFF'}
              />
            </TouchableOpacity>
          </View>
          <Text style={styles.inputHint}>
            Press Enter to send • Shift+Enter for new line
          </Text>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#FFFFFF',
  },
  keyboardAvoidingView: {
    flex: 1,
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 32,
  },
  loadingText: {
    marginTop: 16,
    fontSize: 16,
    color: '#666666',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingVertical: 16,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E8E8E8',
  },
  backButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: '#F8F9FA',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 16,
  },
  headerContent: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
  },
  headerText: {
    marginLeft: 8,
    fontSize: 20,
    fontWeight: '600',
    color: '#333333',
  },
  newSessionButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: '#F0F7FF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  vitalChipsContainer: {
    backgroundColor: '#FAFAFA',
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#E8E8E8',
  },
  patientInfo: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 8,
  },
  patientName: {
    fontSize: 14,
    fontWeight: '600',
    color: '#333333',
    marginLeft: 6,
  },
  vitalChips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  vitalChip: {
    backgroundColor: '#F0F7FF',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E3F2FD',
  },
  alertChip: {
    backgroundColor: '#FFF5F5',
    borderColor: '#FFB3B3',
  },
  vitalText: {
    fontSize: 12,
    fontWeight: '500',
    color: '#4285F4',
  },
  alertText: {
    color: '#D32F2F',
  },
  messagesContainer: {
    flex: 1,
  },
  messagesContent: {
    paddingHorizontal: 20,
    paddingVertical: 16,
  },
  welcomeContainer: {
    alignItems: 'center',
    paddingVertical: 40,
  },
  initialLoadingContainer: {
    alignItems: 'center',
    paddingVertical: 60,
  },
  initialLoadingText: {
    marginTop: 16,
    fontSize: 16,
    color: '#666666',
    textAlign: 'center',
  },
  welcomeIcon: {
    width: 80,
    height: 80,
    borderRadius: 40,
    backgroundColor: '#F0F7FF',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 24,
  },
  welcomeText: {
    fontSize: 20,
    fontWeight: '600',
    color: '#333333',
    marginBottom: 8,
  },
  welcomeSubText: {
    fontSize: 16,
    color: '#666666',
    textAlign: 'center',
    lineHeight: 24,
    marginBottom: 32,
    paddingHorizontal: 20,
  },
  suggestedContainer: {
    width: '100%',
    alignItems: 'center',
  },
  suggestedTitle: {
    fontSize: 16,
    fontWeight: '600',
    color: '#333333',
    marginBottom: 16,
  },
  suggestedGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 8,
  },
  suggestedChip: {
    backgroundColor: '#FAFAFA',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#E8E8E8',
  },
  suggestedText: {
    fontSize: 12,
    color: '#4285F4',
    fontWeight: '500',
  },
  messageContainer: {
    marginVertical: 6,
  },
  userMessage: {
    alignItems: 'flex-end',
  },
  aiMessage: {
    alignItems: 'flex-start',
  },
  messageBubble: {
    maxWidth: '85%',
    padding: 12,
    borderRadius: 12,
  },
  userBubble: {
    backgroundColor: '#4285F4',
  },
  aiBubble: {
    backgroundColor: '#FAFAFA',
    borderWidth: 1,
    borderColor: '#E8E8E8',
  },
  messageText: {
    fontSize: 16,
    lineHeight: 22,
  },
  userText: {
    color: '#FFFFFF',
  },
  aiText: {
    color: '#333333',
  },
  messageTime: {
    fontSize: 12,
    marginTop: 6,
  },
  userTime: {
    color: 'rgba(255, 255, 255, 0.7)',
  },
  aiTime: {
    color: '#666666',
  },
  loadingMessage: {
    alignItems: 'flex-start',
    marginVertical: 6,
  },
  typingBubble: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FAFAFA',
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E8E8E8',
  },
  typingText: {
    marginLeft: 8,
    fontSize: 14,
    color: '#666666',
  },
  inputContainer: {
    paddingHorizontal: 20,
    paddingVertical: 16,
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderTopColor: '#E8E8E8',
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 12,
    marginBottom: 8,
  },
  textInput: {
    flex: 1,
    marginBottom: -25,
    minHeight: 60,
    maxHeight: 120,
    marginTop: 10,
  },
  inputHint: {
    fontSize: 12,
    color: '#999999',
    textAlign: 'center',
  },
  sendButton: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: '#4285F4',
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 2,
    shadowColor: '#4285F4',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.2,
    shadowRadius: 4,
  },
  sendButtonDisabled: {
    backgroundColor: '#E8E8E8',
    elevation: 0,
    shadowOpacity: 0,
  },
})

export default DoctorAIChatRoomScreen
