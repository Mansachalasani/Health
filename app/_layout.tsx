import {syncVisits} from '../lib/visitQueue'
import {showToast} from '../utils/toast'
import React from 'react'
import { Stack } from 'expo-router'
import { Provider as PaperProvider } from 'react-native-paper'
import { AuthProvider, useAuth } from '../contexts/AuthContext'
import Loader from '~/components/Loader'
import Toast from 'react-native-toast-message'
import { toastConfig } from '~/utils/toast'

// Custom theme for React Native Paper
const theme = {
  colors: {
    primary: '#2196F3',
    accent: '#4CAF50',
    background: '#f5f5f5',
    surface: '#ffffff',
    text: '#333333',
    disabled: '#cccccc',
    placeholder: '#999999',
    backdrop: 'rgba(0, 0, 0, 0.5)',
  },
}

function RootLayoutNav() {
  const {user}=useAuth()
  React.useEffect(()=>{
    if(!user || typeof window==='undefined')return
    const sync=()=>syncVisits(user.id).catch(()=>showToast.error('Sync pending','Check your connection and access before retrying.'))
    const done=()=>showToast.success('Offline visit synced')
    window.addEventListener('online',sync)
    window.addEventListener('hb-pending',sync)
    window.addEventListener('hb-synced',done)
    const timer=setInterval(sync,60000)
    sync()
    return ()=>{
      clearInterval(timer)
      window.removeEventListener('online',sync)
      window.removeEventListener('hb-pending',sync)
      window.removeEventListener('hb-synced',done)
    }
  },[user?.id])

  // if (loading) {
  //   return <Loader isOpen={true} />
  // }

  return (
    <>
      <Stack screenOptions={{ headerShown: false }}>
        <Stack.Screen name="auth" options={{ headerShown: false }} />
        <Stack.Screen name="patient" options={{ headerShown: false }} />
        <Stack.Screen name="doctor" options={{ headerShown: false }} />
        <Stack.Screen name="admin" options={{ headerShown: false }} />
      </Stack>

      <Toast config={toastConfig} />
    </>
  )
}

export default function RootLayout() {
  return (
    <PaperProvider theme={theme}>
      <AuthProvider>
        <RootLayoutNav />
      </AuthProvider>
    </PaperProvider>
  )
}
