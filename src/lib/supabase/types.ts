export type UserRole = 'admin' | 'partner' | 'child'
export type ThemePreference = 'light' | 'dark' | 'rose'
export type NotificationCategory = 'notes' | 'vault' | 'todos' | 'human_chat' | 'ai_chat' | 'images'
export type TimezonePreference = string

export type Database = {
  public: {
    Tables: {
      profiles: {
        Row: {
          id: string
          user_id: string
          display_name: string
          role: UserRole
          avatar_url: string | null
          profile_handle: string | null
          profile_status: string | null
          profile_bio: string | null
          profile_banner_url: string | null
          profile_accent_color: string | null
          profile_badges: string[] | null
          favorite_games: string[] | null
          theme_preference: ThemePreference
          timezone_preference: TimezonePreference
          notifications_enabled: boolean
          notification_categories: NotificationCategory[]
          notifications_last_seen_at: string
          nav_order: string[] | null
          custom_bg_enabled: boolean
          custom_bg_color: string
          last_active_at: string | null
          created_at: string
          edited_at: string | null
        }
        Insert: {
          id?: string
          user_id: string
          display_name: string
          role?: UserRole
          avatar_url?: string | null
          profile_handle?: string | null
          profile_status?: string | null
          profile_bio?: string | null
          profile_banner_url?: string | null
          profile_accent_color?: string | null
          profile_badges?: string[] | null
          favorite_games?: string[] | null
          theme_preference?: ThemePreference
          timezone_preference?: TimezonePreference
          notifications_enabled?: boolean
          notification_categories?: NotificationCategory[]
          notifications_last_seen_at?: string
          nav_order?: string[] | null
          custom_bg_enabled?: boolean
          custom_bg_color?: string
          last_active_at?: string | null
          created_at?: string
          edited_at?: string | null
        }
        Update: {
          id?: string
          user_id?: string
          display_name?: string
          role?: UserRole
          avatar_url?: string | null
          profile_handle?: string | null
          profile_status?: string | null
          profile_bio?: string | null
          profile_banner_url?: string | null
          profile_accent_color?: string | null
          profile_badges?: string[] | null
          favorite_games?: string[] | null
          theme_preference?: ThemePreference
          timezone_preference?: TimezonePreference
          notifications_enabled?: boolean
          notification_categories?: NotificationCategory[]
          notifications_last_seen_at?: string
          nav_order?: string[] | null
          custom_bg_enabled?: boolean
          custom_bg_color?: string
          last_active_at?: string | null
          created_at?: string
          edited_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: 'profiles_user_id_fkey'
            columns: ['user_id']
            isOneToOne: true
            referencedRelation: 'users'
            referencedColumns: ['id']
          }
        ]
      }
      notes: {
        Row: {
          id: string
          owner_id: string
          title: string
          content: string | null
          is_shared: boolean
          tags: string[]
          folder_path: string | null
          search_vector: unknown | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          owner_id: string
          title: string
          content?: string | null
          is_shared?: boolean
          tags?: string[]
          folder_path?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          owner_id?: string
          title?: string
          content?: string | null
          is_shared?: boolean
          tags?: string[]
          folder_path?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'notes_owner_id_fkey'
            columns: ['owner_id']
            isOneToOne: false
            referencedRelation: 'users'
            referencedColumns: ['id']
          }
        ]
      }
      documents: {
        Row: {
          id: string
          owner_id: string
          file_name: string
          storage_path: string
          mime_type: string
          is_shared: boolean
          tags: string[]
          folder_path: string | null
          size: number
          created_at: string
          edited_at: string | null
        }
        Insert: {
          id?: string
          owner_id: string
          file_name: string
          storage_path: string
          mime_type: string
          is_shared?: boolean
          tags?: string[]
          folder_path?: string | null
          size: number
          created_at?: string
        }
        Update: {
          id?: string
          owner_id?: string
          file_name?: string
          storage_path?: string
          mime_type?: string
          is_shared?: boolean
          tags?: string[]
          folder_path?: string | null
          size?: number
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'documents_owner_id_fkey'
            columns: ['owner_id']
            isOneToOne: false
            referencedRelation: 'users'
            referencedColumns: ['id']
          }
        ]
      }
      chat_threads: {
        Row: {
          id: string
          owner_id: string
          archived_at: string | null
          pinned_at: string | null
          is_shared: boolean
          is_generating: boolean
          generation_started_at: string | null
          title: string
          model: string
          created_at: string
          edited_at: string | null
        }
        Insert: {
          id?: string
          owner_id: string
          archived_at?: string | null
          pinned_at?: string | null
          is_shared?: boolean
          is_generating?: boolean
          generation_started_at?: string | null
          title?: string
          model?: string
          created_at?: string
        }
        Update: {
          id?: string
          owner_id?: string
          archived_at?: string | null
          pinned_at?: string | null
          is_shared?: boolean
          is_generating?: boolean
          generation_started_at?: string | null
          title?: string
          model?: string
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'chat_threads_owner_id_fkey'
            columns: ['owner_id']
            isOneToOne: false
            referencedRelation: 'users'
            referencedColumns: ['id']
          }
        ]
      }
      chat_messages: {
        Row: {
          id: string
          thread_id: string
          role: string
          content: string
          image_storage_path: string | null
          image_mime_type: string | null
          sender_id: string | null
          reply_to_message_id: string | null
          created_at: string
          edited_at: string | null
        }
        Insert: {
          id?: string
          thread_id: string
          role: string
          content: string
          image_storage_path?: string | null
          image_mime_type?: string | null
          sender_id?: string | null
          reply_to_message_id?: string | null
          created_at?: string
          edited_at?: string | null
        }
        Update: {
          id?: string
          thread_id?: string
          role?: string
          content?: string
          image_storage_path?: string | null
          image_mime_type?: string | null
          sender_id?: string | null
          reply_to_message_id?: string | null
          created_at?: string
          edited_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: 'chat_messages_thread_id_fkey'
            columns: ['thread_id']
            isOneToOne: false
            referencedRelation: 'chat_threads'
            referencedColumns: ['id']
          }
        ]
      }
      chat_message_reactions: {
        Row: {
          id: string
          message_id: string
          user_id: string
          emoji: string
          created_at: string
          edited_at: string | null
        }
        Insert: {
          id?: string
          message_id: string
          user_id: string
          emoji: string
          created_at?: string
        }
        Update: {
          id?: string
          message_id?: string
          user_id?: string
          emoji?: string
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'chat_message_reactions_message_id_fkey'
            columns: ['message_id']
            isOneToOne: false
            referencedRelation: 'chat_messages'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'chat_message_reactions_user_id_fkey'
            columns: ['user_id']
            isOneToOne: false
            referencedRelation: 'users'
            referencedColumns: ['id']
          }
        ]
      }
      generated_images: {
        Row: {
          id: string
          owner_id: string
          prompt: string
          storage_path: string
          model: string
          created_at: string
          edited_at: string | null
        }
        Insert: {
          id?: string
          owner_id: string
          prompt: string
          storage_path: string
          model: string
          created_at?: string
        }
        Update: {
          id?: string
          owner_id?: string
          prompt?: string
          storage_path?: string
          model?: string
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'generated_images_owner_id_fkey'
            columns: ['owner_id']
            isOneToOne: false
            referencedRelation: 'users'
            referencedColumns: ['id']
          }
        ]
      }
      meme_images: {
        Row: {
          id: string
          owner_id: string
          storage_path: string
          note: string | null
          mime_type: string | null
          original_filename: string | null
          created_at: string
        }
        Insert: {
          id?: string
          owner_id: string
          storage_path: string
          note?: string | null
          mime_type?: string | null
          original_filename?: string | null
          created_at?: string
        }
        Update: {
          id?: string
          owner_id?: string
          storage_path?: string
          note?: string | null
          mime_type?: string | null
          original_filename?: string | null
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'meme_images_owner_id_fkey'
            columns: ['owner_id']
            isOneToOne: false
            referencedRelation: 'users'
            referencedColumns: ['id']
          }
        ]
      }
      activity_events: {
        Row: {
          id: string
          actor_user_id: string
          category: NotificationCategory
          entity_type: string
          entity_id: string
          action: string
          title: string
          href: string
          created_at: string
          edited_at: string | null
        }
        Insert: {
          id?: string
          actor_user_id: string
          category: NotificationCategory
          entity_type: string
          entity_id: string
          action: string
          title: string
          href: string
          created_at?: string
        }
        Update: {
          id?: string
          actor_user_id?: string
          category?: NotificationCategory
          entity_type?: string
          entity_id?: string
          action?: string
          title?: string
          href?: string
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'activity_events_actor_user_id_fkey'
            columns: ['actor_user_id']
            isOneToOne: false
            referencedRelation: 'users'
            referencedColumns: ['id']
          }
        ]
      }
      human_chat_channels: {
        Row: {
          id: string
          owner_id: string
          name: string
          archived_at: string | null
          pinned_at: string | null
          weather_bot_enabled: boolean
          weather_zip: string | null
          time_bot_enabled: boolean
          time_bot_controls_visible: boolean
          time_bot_favorites: string[]
          time_bot_stopwatch_started_at: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          owner_id: string
          name?: string
          archived_at?: string | null
          pinned_at?: string | null
          weather_bot_enabled?: boolean
          weather_zip?: string | null
          time_bot_enabled?: boolean
          time_bot_controls_visible?: boolean
          time_bot_favorites?: string[]
          time_bot_stopwatch_started_at?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          owner_id?: string
          name?: string
          archived_at?: string | null
          pinned_at?: string | null
          weather_bot_enabled?: boolean
          weather_zip?: string | null
          time_bot_enabled?: boolean
          time_bot_controls_visible?: boolean
          time_bot_favorites?: string[]
          time_bot_stopwatch_started_at?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'human_chat_channels_owner_id_fkey'
            columns: ['owner_id']
            isOneToOne: false
            referencedRelation: 'users'
            referencedColumns: ['id']
          }
        ]
      }
      human_chat_channel_members: {
        Row: {
          id: string
          channel_id: string
          user_id: string
          created_at: string
          edited_at: string | null
        }
        Insert: {
          id?: string
          channel_id: string
          user_id: string
          created_at?: string
        }
        Update: {
          id?: string
          channel_id?: string
          user_id?: string
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'human_chat_channel_members_channel_id_fkey'
            columns: ['channel_id']
            isOneToOne: false
            referencedRelation: 'human_chat_channels'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'human_chat_channel_members_user_id_fkey'
            columns: ['user_id']
            isOneToOne: false
            referencedRelation: 'users'
            referencedColumns: ['id']
          }
        ]
      }
      human_chat_messages: {
        Row: {
          id: string
          channel_id: string
          author_id: string | null
          bot_name: string | null
          content: string | null
          image_storage_path: string | null
          image_mime_type: string | null
          reply_to_message_id: string | null
          created_at: string
          edited_at: string | null
        }
        Insert: {
          id?: string
          channel_id: string
          author_id?: string | null
          bot_name?: string | null
          content?: string | null
          image_storage_path?: string | null
          image_mime_type?: string | null
          reply_to_message_id?: string | null
          created_at?: string
        }
        Update: {
          id?: string
          channel_id?: string
          author_id?: string | null
          bot_name?: string | null
          content?: string | null
          image_storage_path?: string | null
          image_mime_type?: string | null
          reply_to_message_id?: string | null
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'human_chat_messages_channel_id_fkey'
            columns: ['channel_id']
            isOneToOne: false
            referencedRelation: 'human_chat_channels'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'human_chat_messages_author_id_fkey'
            columns: ['author_id']
            isOneToOne: false
            referencedRelation: 'users'
            referencedColumns: ['id']
          }
        ]
      }
      human_chat_message_reactions: {
        Row: {
          id: string
          message_id: string
          user_id: string
          emoji: string
          created_at: string
          edited_at: string | null
        }
        Insert: {
          id?: string
          message_id: string
          user_id: string
          emoji: string
          created_at?: string
        }
        Update: {
          id?: string
          message_id?: string
          user_id?: string
          emoji?: string
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'human_chat_message_reactions_message_id_fkey'
            columns: ['message_id']
            isOneToOne: false
            referencedRelation: 'human_chat_messages'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'human_chat_message_reactions_user_id_fkey'
            columns: ['user_id']
            isOneToOne: false
            referencedRelation: 'users'
            referencedColumns: ['id']
          }
        ]
      }
      archive_sources: {
        Row: {
          id: string
          provider: string
          source_name: string
          source_external_id: string | null
          imported_by: string
          imported_at: string
          metadata: Record<string, unknown>
        }
        Insert: {
          id?: string
          provider: string
          source_name: string
          source_external_id?: string | null
          imported_by: string
          imported_at?: string
          metadata?: Record<string, unknown>
        }
        Update: {
          id?: string
          provider?: string
          source_name?: string
          source_external_id?: string | null
          imported_by?: string
          imported_at?: string
          metadata?: Record<string, unknown>
        }
        Relationships: [
          {
            foreignKeyName: 'archive_sources_imported_by_fkey'
            columns: ['imported_by']
            isOneToOne: false
            referencedRelation: 'users'
            referencedColumns: ['id']
          }
        ]
      }
      archive_spaces: {
        Row: {
          id: string
          source_id: string
          name: string
          external_id: string | null
          position: number
          created_at: string
        }
        Insert: {
          id?: string
          source_id: string
          name: string
          external_id?: string | null
          position?: number
          created_at?: string
        }
        Update: {
          id?: string
          source_id?: string
          name?: string
          external_id?: string | null
          position?: number
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'archive_spaces_source_id_fkey'
            columns: ['source_id']
            isOneToOne: false
            referencedRelation: 'archive_sources'
            referencedColumns: ['id']
          }
        ]
      }
      archive_channels: {
        Row: {
          id: string
          source_id: string
          space_id: string | null
          name: string
          external_id: string | null
          topic: string | null
          position: number
          message_count: number
          created_at: string
        }
        Insert: {
          id?: string
          source_id: string
          space_id?: string | null
          name: string
          external_id?: string | null
          topic?: string | null
          position?: number
          message_count?: number
          created_at?: string
        }
        Update: {
          id?: string
          source_id?: string
          space_id?: string | null
          name?: string
          external_id?: string | null
          topic?: string | null
          position?: number
          message_count?: number
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'archive_channels_source_id_fkey'
            columns: ['source_id']
            isOneToOne: false
            referencedRelation: 'archive_sources'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'archive_channels_space_id_fkey'
            columns: ['space_id']
            isOneToOne: false
            referencedRelation: 'archive_spaces'
            referencedColumns: ['id']
          }
        ]
      }
      archive_messages: {
        Row: {
          id: string
          source_id: string
          channel_id: string
          external_id: string
          author_external_id: string | null
          author_name: string
          author_avatar_url: string | null
          content: string
          message_created_at: string
          raw_payload: Record<string, unknown>
          imported_at: string
        }
        Insert: {
          id?: string
          source_id: string
          channel_id: string
          external_id: string
          author_external_id?: string | null
          author_name: string
          author_avatar_url?: string | null
          content?: string
          message_created_at: string
          raw_payload?: Record<string, unknown>
          imported_at?: string
        }
        Update: {
          id?: string
          source_id?: string
          channel_id?: string
          external_id?: string
          author_external_id?: string | null
          author_name?: string
          author_avatar_url?: string | null
          content?: string
          message_created_at?: string
          raw_payload?: Record<string, unknown>
          imported_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'archive_messages_source_id_fkey'
            columns: ['source_id']
            isOneToOne: false
            referencedRelation: 'archive_sources'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'archive_messages_channel_id_fkey'
            columns: ['channel_id']
            isOneToOne: false
            referencedRelation: 'archive_channels'
            referencedColumns: ['id']
          }
        ]
      }
      archive_attachments: {
        Row: {
          id: string
          source_id: string
          channel_id: string
          message_id: string
          external_id: string | null
          kind: string
          file_name: string | null
          mime_type: string | null
          file_size_bytes: number | null
          remote_url: string | null
          storage_path: string | null
          created_at: string
        }
        Insert: {
          id?: string
          source_id: string
          channel_id: string
          message_id: string
          external_id?: string | null
          kind?: string
          file_name?: string | null
          mime_type?: string | null
          file_size_bytes?: number | null
          remote_url?: string | null
          storage_path?: string | null
          created_at?: string
        }
        Update: {
          id?: string
          source_id?: string
          channel_id?: string
          message_id?: string
          external_id?: string | null
          kind?: string
          file_name?: string | null
          mime_type?: string | null
          file_size_bytes?: number | null
          remote_url?: string | null
          storage_path?: string | null
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'archive_attachments_source_id_fkey'
            columns: ['source_id']
            isOneToOne: false
            referencedRelation: 'archive_sources'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'archive_attachments_channel_id_fkey'
            columns: ['channel_id']
            isOneToOne: false
            referencedRelation: 'archive_channels'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'archive_attachments_message_id_fkey'
            columns: ['message_id']
            isOneToOne: false
            referencedRelation: 'archive_messages'
            referencedColumns: ['id']
          }
        ]
      }
      archive_import_jobs: {
        Row: {
          id: string
          provider: string
          source_name: string
          status: string
          dry_run: boolean
          idempotency_key: string | null
          input_filename: string | null
          created_by: string
          created_at: string
          started_at: string | null
          finished_at: string | null
          summary: Record<string, unknown>
          error_text: string | null
          source_id: string | null
        }
        Insert: {
          id?: string
          provider: string
          source_name: string
          status?: string
          dry_run?: boolean
          idempotency_key?: string | null
          input_filename?: string | null
          created_by: string
          created_at?: string
          started_at?: string | null
          finished_at?: string | null
          summary?: Record<string, unknown>
          error_text?: string | null
          source_id?: string | null
        }
        Update: {
          id?: string
          provider?: string
          source_name?: string
          status?: string
          dry_run?: boolean
          idempotency_key?: string | null
          input_filename?: string | null
          created_by?: string
          created_at?: string
          started_at?: string | null
          finished_at?: string | null
          summary?: Record<string, unknown>
          error_text?: string | null
          source_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: 'archive_import_jobs_created_by_fkey'
            columns: ['created_by']
            isOneToOne: false
            referencedRelation: 'users'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'archive_import_jobs_source_id_fkey'
            columns: ['source_id']
            isOneToOne: false
            referencedRelation: 'archive_sources'
            referencedColumns: ['id']
          }
        ]
      }
      invitations: {
        Row: {
          id: string
          email: string
          role: UserRole
          invited_by: string
          token: string
          accepted_at: string | null
          created_at: string
          edited_at: string | null
        }
        Insert: {
          id?: string
          email: string
          role: UserRole
          invited_by: string
          token?: string
          accepted_at?: string | null
          created_at?: string
        }
        Update: {
          id?: string
          email?: string
          role?: UserRole
          invited_by?: string
          token?: string
          accepted_at?: string | null
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'invitations_invited_by_fkey'
            columns: ['invited_by']
            isOneToOne: false
            referencedRelation: 'users'
            referencedColumns: ['id']
          }
        ]
      }
      app_settings: {
        Row: {
          id: boolean
          platform_name: string
          child_all_chat_models: boolean
          child_media_generation: boolean
          billing_openai_gpt4o_input_per_mtok: number
          billing_openai_gpt4o_output_per_mtok: number
          billing_anthropic_sonnet_input_per_mtok: number
          billing_anthropic_sonnet_output_per_mtok: number
          billing_gpt_image_15_per_image: number
          billing_gpt_image_1_per_image: number
          billing_dalle3_per_image: number
          billing_fallback_image_per_image: number
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          id?: boolean
          platform_name?: string
          child_all_chat_models?: boolean
          child_media_generation?: boolean
          billing_openai_gpt4o_input_per_mtok?: number
          billing_openai_gpt4o_output_per_mtok?: number
          billing_anthropic_sonnet_input_per_mtok?: number
          billing_anthropic_sonnet_output_per_mtok?: number
          billing_gpt_image_15_per_image?: number
          billing_gpt_image_1_per_image?: number
          billing_dalle3_per_image?: number
          billing_fallback_image_per_image?: number
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          id?: boolean
          platform_name?: string
          child_all_chat_models?: boolean
          child_media_generation?: boolean
          billing_openai_gpt4o_input_per_mtok?: number
          billing_openai_gpt4o_output_per_mtok?: number
          billing_anthropic_sonnet_input_per_mtok?: number
          billing_anthropic_sonnet_output_per_mtok?: number
          billing_gpt_image_15_per_image?: number
          billing_gpt_image_1_per_image?: number
          billing_dalle3_per_image?: number
          billing_fallback_image_per_image?: number
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: 'app_settings_updated_by_fkey'
            columns: ['updated_by']
            isOneToOne: false
            referencedRelation: 'users'
            referencedColumns: ['id']
          }
        ]
      }
      todo_cards: {
        Row: {
          id: string
          owner_id: string
          title: string
          is_shared: boolean
          color: string
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          owner_id: string
          title?: string
          is_shared?: boolean
          color?: string
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          owner_id?: string
          title?: string
          is_shared?: boolean
          color?: string
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'todo_cards_owner_id_fkey'
            columns: ['owner_id']
            isOneToOne: false
            referencedRelation: 'users'
            referencedColumns: ['id']
          }
        ]
      }
      todo_items: {
        Row: {
          id: string
          card_id: string
          text: string
          is_done: boolean
          position: number
          created_at: string
          edited_at: string | null
        }
        Insert: {
          id?: string
          card_id: string
          text: string
          is_done?: boolean
          position?: number
          created_at?: string
        }
        Update: {
          id?: string
          card_id?: string
          text?: string
          is_done?: boolean
          position?: number
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'todo_items_card_id_fkey'
            columns: ['card_id']
            isOneToOne: false
            referencedRelation: 'todo_cards'
            referencedColumns: ['id']
          }
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      delete_archive_source: {
        Args: { p_source_id: string }
        Returns: boolean
      }
    }
    Enums: {
      user_role: UserRole
    }
  }
}
