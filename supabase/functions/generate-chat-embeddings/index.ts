import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers':
    'authorization, x-client-info, apikey, content-type',
}

interface ChatEmbeddingPayload {
  messageId: string
  messageText: string
}

serve(async (req) => {
  // Handle CORS preflight
  if (req.method === 'OPTIONS') {
    console.log('[generate-chat-embeddings] OPTIONS preflight')
    return new Response('ok', { headers: corsHeaders })
  }

  console.log('[generate-chat-embeddings] Request method:', req.method)

  if (req.method !== 'POST') {
    console.log('[generate-chat-embeddings] Invalid method:', req.method)
    return new Response(
      JSON.stringify({ error: 'Only POST is supported' }),
      {
        status: 405,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      },
    )
  }

  try {
    const supabaseClient = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
    )

    const body: ChatEmbeddingPayload = await req.json()
    console.log('[generate-chat-embeddings] Parsed body:', body)

    const { messageId, messageText } = body

    if (!messageId || !messageText) {
      console.error(
        '[generate-chat-embeddings] Missing messageId or messageText',
      )
      return new Response(
        JSON.stringify({
          error: 'messageId and messageText are required',
        }),
        {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        },
      )
    }

    console.log(
      `[generate-chat-embeddings] Generating embedding for message ${messageId}`,
    )

    // Call OpenAI embeddings API
    const openaiResponse = await fetch(
      'https://api.openai.com/v1/embeddings',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${Deno.env.get('OPENAI_API_KEY')}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          input: messageText,
          model: 'text-embedding-ada-002',
        }),
      },
    )

    if (!openaiResponse.ok) {
      const errorText = await openaiResponse.text()
      console.error(
        '[generate-chat-embeddings] OpenAI API error:',
        openaiResponse.status,
        errorText,
      )
      return new Response(
        JSON.stringify({ error: 'Failed to generate chat embedding' }),
        {
          status: 500,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        },
      )
    }

    const embeddingData = await openaiResponse.json()
    const embedding = embeddingData.data?.[0]?.embedding

    console.log(
      '[generate-chat-embeddings] Embedding length:',
      embedding ? embedding.length : 'undefined',
    )

    if (!embedding) {
      console.error('[generate-chat-embeddings] No embedding returned')
      return new Response(
        JSON.stringify({ error: 'No embedding returned from OpenAI' }),
        {
          status: 500,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        },
      )
    }

    // Store embedding on chat_messages row
    const { error: updateError } = await supabaseClient
      .from('chat_messages')
      .update({ embedding })
      .eq('id', messageId)

    if (updateError) {
      console.error(
        '[generate-chat-embeddings] Supabase update error:',
        updateError,
      )
      return new Response(
        JSON.stringify({
          error: 'Failed to update chat message with embedding',
        }),
        {
          status: 500,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        },
      )
    }

    console.log(
      '[generate-chat-embeddings] Successfully stored embedding for message',
      messageId,
    )

    return new Response(
      JSON.stringify({
        success: true,
        message: 'Chat embedding generated and stored successfully',
        messageId,
      }),
      {
        status: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      },
    )
  } catch (error) {
    console.error('[generate-chat-embeddings] Unexpected error:', error)
    return new Response(JSON.stringify({ error: 'Internal server error' }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  }
})
