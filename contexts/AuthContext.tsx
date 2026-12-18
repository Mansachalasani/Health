import React, { createContext, useContext, useEffect, useState } from 'react'
import { User } from '@supabase/supabase-js'
import { router } from 'expo-router'
import {
  supabase,
  getUserRole,
  getPatientProfile,
  getDoctorProfile,
  getAdminProfile,
  UserRole,
  Patient,
  FieldDoctor,
  Admin,
} from '../lib/supabase'

// Keep your canonical role strings (includes org_admin)
type AppUserRole = Omit<UserRole, 'role'> & {
  role: 'patient' | 'field_doctor' | 'admin' | 'org_admin'
}

interface AuthContextType {
  user: User | null
  userRole: AppUserRole | null
  userProfile: Patient | FieldDoctor | Admin | null
  loading: boolean
  signIn: (email: string, password: string) => Promise<{ data: any; error: any }>
  signUp: (email: string, password: string, userData: any) => Promise<{ error: any }>
  signOut: () => Promise<void>
  refreshProfile: () => Promise<void>
}

const AuthContext = createContext<AuthContextType | undefined>(undefined)

export const useAuth = () => {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used within AuthProvider')
  return ctx
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null)
  const [userRole, setUserRole] = useState<AppUserRole | null>(null)
  const [userProfile, setUserProfile] = useState<Patient | FieldDoctor | Admin | null>(null)
  const [loading, setLoading] = useState(true)

  const generation = React.useRef(0)
  const handleAuthAndNavigation = async (authUser: User | null, navigate = true) => {
    const current = ++generation.current
    setLoading(true)
    try {
      const membership = authUser ? await getUserRole(authUser.id) : null
      if (current !== generation.current) return
      if (!authUser || !membership) {
        setUser(null)
        setUserRole(null)
        setUserProfile(null)
        if (navigate) router.replace('/')
        return
      }
      const role = membership.role
      const profile = await (role === 'patient' ? getPatientProfile :
        role === 'field_doctor' ? getDoctorProfile : getAdminProfile)(authUser.id)
      if (current !== generation.current) return
      setUser(authUser)
      setUserRole(membership)
      setUserProfile(profile)
      if (navigate) router.replace(({ patient:'/patient', field_doctor:'/doctor',
        admin:'/admin', org_admin:'/organization' } as const)[role])
    } finally {
      if (current === generation.current) setLoading(false)
    }
  }
  const signIn = (email: string, password: string) =>
    supabase.auth.signInWithPassword({email:email.trim(),password})
  useEffect(() => {
    let active = true
    let last: string | null | undefined
    const {data:{subscription}} = supabase.auth.onAuthStateChange((event, session) => {
      const id = session?.user.id ?? null
      if (last === id) return
      last = id
      setTimeout(() => {
        if (active && last === id) void handleAuthAndNavigation(session?.user ?? null,
          !!session || event === 'SIGNED_OUT')
      }, 0)
    })
    return () => { active=false; subscription.unsubscribe() }
  }, [])
  const signUp = async (email: string,password: string,userData: any) => {
    const {error} = await supabase.auth.signUp({email,password,options:{data:userData}})
    return {error}
  }

  const signOut = async () => {
    await supabase.auth.signOut()
  }

  const refreshProfile = async () => {
    if (user) await handleAuthAndNavigation(user, false)
  }

  return (
    <AuthContext.Provider
      value={{
        user,
        userRole,
        userProfile,
        loading,
        signIn,
        signUp,
        signOut,
        refreshProfile,
      }}
    >
      {children}
    </AuthContext.Provider>
  )
}