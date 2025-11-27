// supabase/functions/chat-similarity-search/index.ts
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers':
    'authorization, x-client-info, apikey, content-type',
};

serve(async (req) => {
  // Handle CORS preflight
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const supabaseClient = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
    );

    const body = await req.json().catch(() => ({}));
    const {
      patientId,
      query,
      limit = 10,
      threshold = 0.7,
    }: {
      patientId?: string;
      query?: string;
      limit?: number;
      threshold?: number;
    } = body;

    if (!patientId || !query) {
      return new Response(
        JSON.stringify({ error: 'Patient ID and query are required' }),
        {
          status: 400,
          headers: {
            ...corsHeaders,
            'Content-Type': 'application/json',
          },
        },
      );
    }

    console.log(
      '[chat-similarity-search] Incoming request',
      JSON.stringify({ patientId, limit, threshold }),
    );

    // 1. Generate embedding for the query text
    const queryEmbedding = await generateQueryEmbedding(query);

    if (!queryEmbedding) {
      return new Response(
        JSON.stringify({ error: 'Failed to generate query embedding' }),
        {
          status: 500,
          headers: {
            ...corsHeaders,
            'Content-Type': 'application/json',
          },
        },
      );
    }

    // 2. Call the new RPC for chat similarity
    const { data: similarMessages, error } = await supabaseClient.rpc(
      'search_similar_chat_messages',
      {
        patient_uuid: patientId,
        query_embedding: queryEmbedding,
        match_threshold: threshold,
        match_count: limit,
      },
    );

    if (error) {
      console.error(
        '[chat-similarity-search] search_similar_chat_messages error:',
        error,
      );
      return new Response(
        JSON.stringify({ error: 'Failed to perform chat similarity search' }),
        {
          status: 500,
          headers: {
            ...corsHeaders,
            'Content-Type': 'application/json',
          },
        },
      );
    }

    console.log(
      '[chat-similarity-search] Retrieved similar messages:',
      similarMessages?.map((m: any) => ({
        id: m.id,
        similarity: m.similarity,
        session_id: m.session_id,
      })),
    );

    // 3. Format results
    const formattedResults = (similarMessages ?? []).map((m: any) => ({
      id: m.id,
      patient_id: m.patient_id,
      role: m.role,
      message: m.message,
      timestamp: m.timestamp,
      session_id: m.session_id,
      similarity: m.similarity,
    }));

    const avgSimilarity =
      formattedResults.length > 0
        ? formattedResults.reduce((sum, r) => sum + (r.similarity ?? 0), 0) /
          formattedResults.length
        : 0;

    return new Response(
      JSON.stringify({
        success: true,
        results: formattedResults,
        patientId,
        query,
        totalResults: formattedResults.length,
        searchMetadata: {
          threshold,
          limit,
          avgSimilarity,
        },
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
    console.error('[chat-similarity-search] Unexpected error:', error);
    return new Response(JSON.stringify({ error: 'Internal server error' }), {
      status: 500,
      headers: {
        ...corsHeaders,
        'Content-Type': 'application/json',
      },
    });
  }
});

async function generateQueryEmbedding(query: string): Promise<number[] | null> {
  try {
    const openaiResponse = await fetch('https://api.openai.com/v1/embeddings', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${Deno.env.get('OPENAI_API_KEY')}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        input: query,
        model: 'text-embedding-ada-002',
      }),
    });

    if (!openaiResponse.ok) {
      console.error(
        '[chat-similarity-search] OpenAI API error:',
        await openaiResponse.text(),
      );
      return null;
    }

    const embeddingData = await openaiResponse.json();
    const embedding = embeddingData?.data?.[0]?.embedding;

    if (!embedding || !Array.isArray(embedding)) {
      console.error(
        '[chat-similarity-search] Invalid embedding response:',
        embeddingData,
      );
      return null;
    }

    return embedding;
  } catch (error) {
    console.error('[chat-similarity-search] Error generating embedding:', error);
    return null;
  }
}
