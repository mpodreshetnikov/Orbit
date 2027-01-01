export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  public: {
    Tables: {
      allowed_users: {
        Row: {
          added_at: string
          auth_user_id: string | null
          email: string
          id: string
        }
        Insert: {
          added_at?: string
          auth_user_id?: string | null
          email: string
          id?: string
        }
        Update: {
          added_at?: string
          auth_user_id?: string | null
          email?: string
          id?: string
        }
        Relationships: []
      }
      body_site_catalog: {
        Row: {
          created_at: string
          id: string
          name_en: string
          name_ru: string
          notes: string | null
          parent_site_code: string | null
          site_code: string
          synonyms_en: string[]
          synonyms_ru: string[]
          updated_at: string
        }
        Insert: {
          created_at?: string
          id?: string
          name_en: string
          name_ru: string
          notes?: string | null
          parent_site_code?: string | null
          site_code: string
          synonyms_en?: string[]
          synonyms_ru?: string[]
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          name_en?: string
          name_ru?: string
          notes?: string | null
          parent_site_code?: string | null
          site_code?: string
          synonyms_en?: string[]
          synonyms_ru?: string[]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "body_site_catalog_parent_site_code_fkey"
            columns: ["parent_site_code"]
            isOneToOne: false
            referencedRelation: "body_site_catalog"
            referencedColumns: ["site_code"]
          },
        ]
      }
      checkup_completions: {
        Row: {
          checkup_item_id: string
          created_at: string
          done_at: string
          evidence_record_id: string | null
          id: string
          note: string | null
        }
        Insert: {
          checkup_item_id: string
          created_at?: string
          done_at: string
          evidence_record_id?: string | null
          id?: string
          note?: string | null
        }
        Update: {
          checkup_item_id?: string
          created_at?: string
          done_at?: string
          evidence_record_id?: string | null
          id?: string
          note?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "checkup_completions_checkup_item_id_fkey"
            columns: ["checkup_item_id"]
            isOneToOne: false
            referencedRelation: "checkup_items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "checkup_completions_evidence_record_id_fkey"
            columns: ["evidence_record_id"]
            isOneToOne: false
            referencedRelation: "medical_records"
            referencedColumns: ["id"]
          },
        ]
      }
      checkup_items: {
        Row: {
          category: Database["public"]["Enums"]["checkup_category"]
          created_at: string
          id: string
          next_due_at: string | null
          notes: string | null
          person_id: string
          planned_on: string | null
          reminder_days_before: number[]
          schedule: Json
          status: Database["public"]["Enums"]["checkup_item_status"]
          title: string
          updated_at: string
          why_links: Json | null
          why_text: string | null
        }
        Insert: {
          category: Database["public"]["Enums"]["checkup_category"]
          created_at?: string
          id?: string
          next_due_at?: string | null
          notes?: string | null
          person_id: string
          planned_on?: string | null
          reminder_days_before?: number[]
          schedule: Json
          status?: Database["public"]["Enums"]["checkup_item_status"]
          title: string
          updated_at?: string
          why_links?: Json | null
          why_text?: string | null
        }
        Update: {
          category?: Database["public"]["Enums"]["checkup_category"]
          created_at?: string
          id?: string
          next_due_at?: string | null
          notes?: string | null
          person_id?: string
          planned_on?: string | null
          reminder_days_before?: number[]
          schedule?: Json
          status?: Database["public"]["Enums"]["checkup_item_status"]
          title?: string
          updated_at?: string
          why_links?: Json | null
          why_text?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "checkup_items_person_id_fkey"
            columns: ["person_id"]
            isOneToOne: false
            referencedRelation: "persons"
            referencedColumns: ["id"]
          },
        ]
      }
      condition_records: {
        Row: {
          condition_id: string | null
          confidence: number | null
          created_at: string
          id: string
          is_llm_extracted: boolean
          is_user_verified: boolean
          proposed_icd_code: string | null
          proposed_name: string | null
          record_id: string
          review_decision: string
          source_anchor: string | null
          status_in_record: string
          supporting_obs_code: string | null
        }
        Insert: {
          condition_id?: string | null
          confidence?: number | null
          created_at?: string
          id?: string
          is_llm_extracted?: boolean
          is_user_verified?: boolean
          proposed_icd_code?: string | null
          proposed_name?: string | null
          record_id: string
          review_decision?: string
          source_anchor?: string | null
          status_in_record: string
          supporting_obs_code?: string | null
        }
        Update: {
          condition_id?: string | null
          confidence?: number | null
          created_at?: string
          id?: string
          is_llm_extracted?: boolean
          is_user_verified?: boolean
          proposed_icd_code?: string | null
          proposed_name?: string | null
          record_id?: string
          review_decision?: string
          source_anchor?: string | null
          status_in_record?: string
          supporting_obs_code?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "condition_records_condition_id_fkey"
            columns: ["condition_id"]
            isOneToOne: false
            referencedRelation: "conditions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "condition_records_record_id_fkey"
            columns: ["record_id"]
            isOneToOne: false
            referencedRelation: "medical_records"
            referencedColumns: ["id"]
          },
        ]
      }
      conditions: {
        Row: {
          code: string | null
          created_at: string
          current_status: string
          deleted_at: string | null
          icd_name_en: string | null
          icd_name_ru: string | null
          id: string
          is_llm_extracted: boolean
          is_user_verified: boolean
          name: string
          notes: string | null
          onset_date: string | null
          person_id: string
          resolved_date: string | null
          updated_at: string
        }
        Insert: {
          code?: string | null
          created_at?: string
          current_status?: string
          deleted_at?: string | null
          icd_name_en?: string | null
          icd_name_ru?: string | null
          id?: string
          is_llm_extracted?: boolean
          is_user_verified?: boolean
          name: string
          notes?: string | null
          onset_date?: string | null
          person_id: string
          resolved_date?: string | null
          updated_at?: string
        }
        Update: {
          code?: string | null
          created_at?: string
          current_status?: string
          deleted_at?: string | null
          icd_name_en?: string | null
          icd_name_ru?: string | null
          id?: string
          is_llm_extracted?: boolean
          is_user_verified?: boolean
          name?: string
          notes?: string | null
          onset_date?: string | null
          person_id?: string
          resolved_date?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "conditions_person_id_fkey"
            columns: ["person_id"]
            isOneToOne: false
            referencedRelation: "persons"
            referencedColumns: ["id"]
          },
        ]
      }
      db_deploy_log: {
        Row: {
          deployed_at: string | null
          deployer: string | null
          git_sha: string | null
          id: number
        }
        Insert: {
          deployed_at?: string | null
          deployer?: string | null
          git_sha?: string | null
          id?: number
        }
        Update: {
          deployed_at?: string | null
          deployer?: string | null
          git_sha?: string | null
          id?: number
        }
        Relationships: []
      }
      finding_type_catalog: {
        Row: {
          created_at: string
          finding_code: string
          id: string
          name_en: string
          name_ru: string
          notes: string | null
          synonyms_en: string[]
          synonyms_ru: string[]
          updated_at: string
        }
        Insert: {
          created_at?: string
          finding_code: string
          id?: string
          name_en: string
          name_ru: string
          notes?: string | null
          synonyms_en?: string[]
          synonyms_ru?: string[]
          updated_at?: string
        }
        Update: {
          created_at?: string
          finding_code?: string
          id?: string
          name_en?: string
          name_ru?: string
          notes?: string | null
          synonyms_en?: string[]
          synonyms_ru?: string[]
          updated_at?: string
        }
        Relationships: []
      }
      mcp_oauth_authorization_codes: {
        Row: {
          auth_user_id: string
          client_id: string
          code_challenge: string
          code_challenge_method: string
          code_hash: string
          consumed_at: string | null
          created_at: string
          expires_at: string
          id: string
          issued_grant_id: string | null
          redirect_uri: string
          resource: string | null
          scope: string
          time_consent_team_id: string | null
          time_replayed_at: string | null
          user_email: string
        }
        Insert: {
          auth_user_id: string
          client_id: string
          code_challenge: string
          code_challenge_method?: string
          code_hash: string
          consumed_at?: string | null
          created_at?: string
          expires_at: string
          id?: string
          issued_grant_id?: string | null
          redirect_uri: string
          resource?: string | null
          scope: string
          time_consent_team_id?: string | null
          time_replayed_at?: string | null
          user_email: string
        }
        Update: {
          auth_user_id?: string
          client_id?: string
          code_challenge?: string
          code_challenge_method?: string
          code_hash?: string
          consumed_at?: string | null
          created_at?: string
          expires_at?: string
          id?: string
          issued_grant_id?: string | null
          redirect_uri?: string
          resource?: string | null
          scope?: string
          time_consent_team_id?: string | null
          time_replayed_at?: string | null
          user_email?: string
        }
        Relationships: [
          {
            foreignKeyName: "mcp_oauth_authorization_codes_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "mcp_oauth_clients"
            referencedColumns: ["client_id"]
          },
          {
            foreignKeyName: "mcp_oauth_authorization_codes_time_consent_team_id_fkey"
            columns: ["time_consent_team_id"]
            isOneToOne: false
            referencedRelation: "time_teams"
            referencedColumns: ["id"]
          },
        ]
      }
      mcp_oauth_clients: {
        Row: {
          client_id: string
          client_name: string | null
          client_uri: string | null
          created_at: string
          disabled_at: string | null
          grant_types: string[]
          id: string
          logo_uri: string | null
          policy_uri: string | null
          redirect_uris: string[]
          response_types: string[]
          scope: string
          software_id: string | null
          software_version: string | null
          token_endpoint_auth_method: string
          tos_uri: string | null
        }
        Insert: {
          client_id: string
          client_name?: string | null
          client_uri?: string | null
          created_at?: string
          disabled_at?: string | null
          grant_types?: string[]
          id?: string
          logo_uri?: string | null
          policy_uri?: string | null
          redirect_uris: string[]
          response_types?: string[]
          scope?: string
          software_id?: string | null
          software_version?: string | null
          token_endpoint_auth_method?: string
          tos_uri?: string | null
        }
        Update: {
          client_id?: string
          client_name?: string | null
          client_uri?: string | null
          created_at?: string
          disabled_at?: string | null
          grant_types?: string[]
          id?: string
          logo_uri?: string | null
          policy_uri?: string | null
          redirect_uris?: string[]
          response_types?: string[]
          scope?: string
          software_id?: string | null
          software_version?: string | null
          token_endpoint_auth_method?: string
          tos_uri?: string | null
        }
        Relationships: []
      }
      mcp_oauth_grants: {
        Row: {
          access_token_expires_at: string
          access_token_hash: string
          auth_user_id: string
          client_id: string
          created_at: string
          id: string
          last_used_at: string | null
          refresh_token_expires_at: string | null
          refresh_token_hash: string | null
          revoked_at: string | null
          rotated_from: string | null
          scope: string
          user_email: string
        }
        Insert: {
          access_token_expires_at: string
          access_token_hash: string
          auth_user_id: string
          client_id: string
          created_at?: string
          id?: string
          last_used_at?: string | null
          refresh_token_expires_at?: string | null
          refresh_token_hash?: string | null
          revoked_at?: string | null
          rotated_from?: string | null
          scope: string
          user_email: string
        }
        Update: {
          access_token_expires_at?: string
          access_token_hash?: string
          auth_user_id?: string
          client_id?: string
          created_at?: string
          id?: string
          last_used_at?: string | null
          refresh_token_expires_at?: string | null
          refresh_token_hash?: string | null
          revoked_at?: string | null
          rotated_from?: string | null
          scope?: string
          user_email?: string
        }
        Relationships: [
          {
            foreignKeyName: "mcp_oauth_grants_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "mcp_oauth_clients"
            referencedColumns: ["client_id"]
          },
          {
            foreignKeyName: "mcp_oauth_grants_rotated_from_fkey"
            columns: ["rotated_from"]
            isOneToOne: false
            referencedRelation: "mcp_oauth_grants"
            referencedColumns: ["id"]
          },
        ]
      }
      measurement_catalog: {
        Row: {
          category: string
          code: string
          created_at: string
          id: string
          name_en: string
          name_ru: string
          sort_order: number
          unit_en: string
          unit_ru: string
          updated_at: string
        }
        Insert: {
          category: string
          code: string
          created_at?: string
          id?: string
          name_en: string
          name_ru: string
          sort_order?: number
          unit_en: string
          unit_ru: string
          updated_at?: string
        }
        Update: {
          category?: string
          code?: string
          created_at?: string
          id?: string
          name_en?: string
          name_ru?: string
          sort_order?: number
          unit_en?: string
          unit_ru?: string
          updated_at?: string
        }
        Relationships: []
      }
      measurements: {
        Row: {
          catalog_id: string
          created_at: string
          created_by_user_id: string
          id: string
          measured_at: string
          notes: string | null
          person_id: string
          updated_at: string
          value: number
        }
        Insert: {
          catalog_id: string
          created_at?: string
          created_by_user_id: string
          id?: string
          measured_at?: string
          notes?: string | null
          person_id: string
          updated_at?: string
          value: number
        }
        Update: {
          catalog_id?: string
          created_at?: string
          created_by_user_id?: string
          id?: string
          measured_at?: string
          notes?: string | null
          person_id?: string
          updated_at?: string
          value?: number
        }
        Relationships: [
          {
            foreignKeyName: "measurements_catalog_id_fkey"
            columns: ["catalog_id"]
            isOneToOne: false
            referencedRelation: "measurement_catalog"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "measurements_person_id_fkey"
            columns: ["person_id"]
            isOneToOne: false
            referencedRelation: "persons"
            referencedColumns: ["id"]
          },
        ]
      }
      med_dose_events: {
        Row: {
          actual_at: string
          created_at: string
          deleted_at: string | null
          id: string
          inventory_intake_id: string | null
          note: string | null
          person_id: string
          planned_intake: Json
          regimen_id: string
          scheduled_at: string
          status: Database["public"]["Enums"]["med_dose_event_status"]
          taken_at: string | null
          updated_at: string
        }
        Insert: {
          actual_at: string
          created_at?: string
          deleted_at?: string | null
          id?: string
          inventory_intake_id?: string | null
          note?: string | null
          person_id: string
          planned_intake: Json
          regimen_id: string
          scheduled_at: string
          status?: Database["public"]["Enums"]["med_dose_event_status"]
          taken_at?: string | null
          updated_at?: string
        }
        Update: {
          actual_at?: string
          created_at?: string
          deleted_at?: string | null
          id?: string
          inventory_intake_id?: string | null
          note?: string | null
          person_id?: string
          planned_intake?: Json
          regimen_id?: string
          scheduled_at?: string
          status?: Database["public"]["Enums"]["med_dose_event_status"]
          taken_at?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "med_dose_events_person_id_fkey"
            columns: ["person_id"]
            isOneToOne: false
            referencedRelation: "persons"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "med_dose_events_regimen_id_fkey"
            columns: ["regimen_id"]
            isOneToOne: false
            referencedRelation: "med_regimens"
            referencedColumns: ["id"]
          },
        ]
      }
      med_inventory_transactions: {
        Row: {
          amount: number
          created_at: string
          event_id: string | null
          id: string
          inventory_intake_id: string | null
          note: string | null
          regimen_id: string
          type: Database["public"]["Enums"]["med_inventory_transaction_type"]
          unit: string
        }
        Insert: {
          amount: number
          created_at?: string
          event_id?: string | null
          id?: string
          inventory_intake_id?: string | null
          note?: string | null
          regimen_id: string
          type: Database["public"]["Enums"]["med_inventory_transaction_type"]
          unit: string
        }
        Update: {
          amount?: number
          created_at?: string
          event_id?: string | null
          id?: string
          inventory_intake_id?: string | null
          note?: string | null
          regimen_id?: string
          type?: Database["public"]["Enums"]["med_inventory_transaction_type"]
          unit?: string
        }
        Relationships: [
          {
            foreignKeyName: "med_inventory_transactions_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "med_dose_events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "med_inventory_transactions_regimen_id_fkey"
            columns: ["regimen_id"]
            isOneToOne: false
            referencedRelation: "med_regimens"
            referencedColumns: ["id"]
          },
        ]
      }
      med_regimens: {
        Row: {
          created_at: string
          custom_name: string
          deleted_at: string | null
          dose_definition: Json | null
          duration: Json
          id: string
          intake_advice_text: string | null
          intake_advice_type:
            | Database["public"]["Enums"]["med_intake_advice_type"]
            | null
          intake_unit: Database["public"]["Enums"]["medication_unit"]
          inventory: Json | null
          notes: string | null
          person_id: string
          reminder_prefs: Json | null
          schedule: Json
          status: Database["public"]["Enums"]["medication_status"]
          updated_at: string
        }
        Insert: {
          created_at?: string
          custom_name: string
          deleted_at?: string | null
          dose_definition?: Json | null
          duration: Json
          id?: string
          intake_advice_text?: string | null
          intake_advice_type?:
            | Database["public"]["Enums"]["med_intake_advice_type"]
            | null
          intake_unit?: Database["public"]["Enums"]["medication_unit"]
          inventory?: Json | null
          notes?: string | null
          person_id: string
          reminder_prefs?: Json | null
          schedule: Json
          status?: Database["public"]["Enums"]["medication_status"]
          updated_at?: string
        }
        Update: {
          created_at?: string
          custom_name?: string
          deleted_at?: string | null
          dose_definition?: Json | null
          duration?: Json
          id?: string
          intake_advice_text?: string | null
          intake_advice_type?:
            | Database["public"]["Enums"]["med_intake_advice_type"]
            | null
          intake_unit?: Database["public"]["Enums"]["medication_unit"]
          inventory?: Json | null
          notes?: string | null
          person_id?: string
          reminder_prefs?: Json | null
          schedule?: Json
          status?: Database["public"]["Enums"]["medication_status"]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "med_regimens_person_id_fkey"
            columns: ["person_id"]
            isOneToOne: false
            referencedRelation: "persons"
            referencedColumns: ["id"]
          },
        ]
      }
      medical_records: {
        Row: {
          created_at: string
          created_by_user_id: string
          id: string
          llm_keywords: string[] | null
          llm_suggested_checkup_completions: Json | null
          llm_summary: string | null
          notes: string | null
          ocr_error: string | null
          ocr_text: string | null
          person_id: string
          processing_run_id: string | null
          processing_started_at: string | null
          record_date: string | null
          record_type: Database["public"]["Enums"]["record_type"]
          removed_at: string | null
          search_vector: unknown
          status: Database["public"]["Enums"]["record_status"]
          structure_error: string | null
          title: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          created_by_user_id: string
          id?: string
          llm_keywords?: string[] | null
          llm_suggested_checkup_completions?: Json | null
          llm_summary?: string | null
          notes?: string | null
          ocr_error?: string | null
          ocr_text?: string | null
          person_id: string
          processing_run_id?: string | null
          processing_started_at?: string | null
          record_date?: string | null
          record_type?: Database["public"]["Enums"]["record_type"]
          removed_at?: string | null
          search_vector?: unknown
          status?: Database["public"]["Enums"]["record_status"]
          structure_error?: string | null
          title: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          created_by_user_id?: string
          id?: string
          llm_keywords?: string[] | null
          llm_suggested_checkup_completions?: Json | null
          llm_summary?: string | null
          notes?: string | null
          ocr_error?: string | null
          ocr_text?: string | null
          person_id?: string
          processing_run_id?: string | null
          processing_started_at?: string | null
          record_date?: string | null
          record_type?: Database["public"]["Enums"]["record_type"]
          removed_at?: string | null
          search_vector?: unknown
          status?: Database["public"]["Enums"]["record_status"]
          structure_error?: string | null
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "medical_records_person_id_fkey"
            columns: ["person_id"]
            isOneToOne: false
            referencedRelation: "persons"
            referencedColumns: ["id"]
          },
        ]
      }
      medication_refill_snoozes: {
        Row: {
          created_at: string
          id: string
          recipient_user_id: string
          regimen_id: string
          snooze_until: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          id?: string
          recipient_user_id: string
          regimen_id: string
          snooze_until: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          recipient_user_id?: string
          regimen_id?: string
          snooze_until?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "medication_refill_snoozes_regimen_id_fkey"
            columns: ["regimen_id"]
            isOneToOne: false
            referencedRelation: "med_regimens"
            referencedColumns: ["id"]
          },
        ]
      }
      money_accounts: {
        Row: {
          account_kind: string
          account_label: string
          created_at: string
          currency: string
          external_account_id: string | null
          id: string
          is_active: boolean
          owner_person_id: string
          source: string
          updated_at: string
        }
        Insert: {
          account_kind: string
          account_label: string
          created_at?: string
          currency: string
          external_account_id?: string | null
          id?: string
          is_active?: boolean
          owner_person_id: string
          source?: string
          updated_at?: string
        }
        Update: {
          account_kind?: string
          account_label?: string
          created_at?: string
          currency?: string
          external_account_id?: string | null
          id?: string
          is_active?: boolean
          owner_person_id?: string
          source?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "money_accounts_owner_person_id_fkey"
            columns: ["owner_person_id"]
            isOneToOne: false
            referencedRelation: "persons"
            referencedColumns: ["id"]
          },
        ]
      }
      money_budget_targets: {
        Row: {
          category_id: string
          created_at: string
          currency: string
          id: string
          month_start: string
          person_id: string
          target_amount: number
          updated_at: string
        }
        Insert: {
          category_id: string
          created_at?: string
          currency: string
          id?: string
          month_start: string
          person_id: string
          target_amount: number
          updated_at?: string
        }
        Update: {
          category_id?: string
          created_at?: string
          currency?: string
          id?: string
          month_start?: string
          person_id?: string
          target_amount?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "money_budget_targets_category_id_fkey"
            columns: ["category_id"]
            isOneToOne: false
            referencedRelation: "money_categories"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "money_budget_targets_person_id_fkey"
            columns: ["person_id"]
            isOneToOne: false
            referencedRelation: "persons"
            referencedColumns: ["id"]
          },
        ]
      }
      money_cards: {
        Row: {
          account_id: string
          card_label: string | null
          created_at: string
          id: string
          last4: string
          updated_at: string
        }
        Insert: {
          account_id: string
          card_label?: string | null
          created_at?: string
          id?: string
          last4: string
          updated_at?: string
        }
        Update: {
          account_id?: string
          card_label?: string | null
          created_at?: string
          id?: string
          last4?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "money_cards_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "money_accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      money_categories: {
        Row: {
          archived_at: string | null
          canonical_category_id: string
          category_kind: Database["public"]["Enums"]["money_category_kind"]
          created_at: string
          created_by: string | null
          depth: number
          id: string
          name_en: string
          name_ru: string
          parent_id: string | null
          slug: string
          sort_order: number
          system_key: string | null
          updated_at: string
        }
        Insert: {
          archived_at?: string | null
          canonical_category_id: string
          category_kind?: Database["public"]["Enums"]["money_category_kind"]
          created_at?: string
          created_by?: string | null
          depth: number
          id?: string
          name_en: string
          name_ru: string
          parent_id?: string | null
          slug: string
          sort_order?: number
          system_key?: string | null
          updated_at?: string
        }
        Update: {
          archived_at?: string | null
          canonical_category_id?: string
          category_kind?: Database["public"]["Enums"]["money_category_kind"]
          created_at?: string
          created_by?: string | null
          depth?: number
          id?: string
          name_en?: string
          name_ru?: string
          parent_id?: string | null
          slug?: string
          sort_order?: number
          system_key?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "money_categories_canonical_category_id_fkey"
            columns: ["canonical_category_id"]
            isOneToOne: false
            referencedRelation: "money_categories"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "money_categories_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "money_categories"
            referencedColumns: ["id"]
          },
        ]
      }
      money_category_rule_run_steps: {
        Row: {
          changed_category: boolean
          created_at: string
          debug_payload: Json
          decision_reason: string
          id: string
          matched: boolean
          next_category_id: string | null
          previous_category_id: string | null
          rule_id: string | null
          rule_kind: Database["public"]["Enums"]["money_rule_kind"] | null
          rule_name: string | null
          rule_run_id: string
          sort_order: number
        }
        Insert: {
          changed_category?: boolean
          created_at?: string
          debug_payload?: Json
          decision_reason: string
          id?: string
          matched?: boolean
          next_category_id?: string | null
          previous_category_id?: string | null
          rule_id?: string | null
          rule_kind?: Database["public"]["Enums"]["money_rule_kind"] | null
          rule_name?: string | null
          rule_run_id: string
          sort_order: number
        }
        Update: {
          changed_category?: boolean
          created_at?: string
          debug_payload?: Json
          decision_reason?: string
          id?: string
          matched?: boolean
          next_category_id?: string | null
          previous_category_id?: string | null
          rule_id?: string | null
          rule_kind?: Database["public"]["Enums"]["money_rule_kind"] | null
          rule_name?: string | null
          rule_run_id?: string
          sort_order?: number
        }
        Relationships: [
          {
            foreignKeyName: "money_category_rule_run_steps_next_category_id_fkey"
            columns: ["next_category_id"]
            isOneToOne: false
            referencedRelation: "money_categories"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "money_category_rule_run_steps_previous_category_id_fkey"
            columns: ["previous_category_id"]
            isOneToOne: false
            referencedRelation: "money_categories"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "money_category_rule_run_steps_rule_id_fkey"
            columns: ["rule_id"]
            isOneToOne: false
            referencedRelation: "money_category_rules"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "money_category_rule_run_steps_rule_run_id_fkey"
            columns: ["rule_run_id"]
            isOneToOne: false
            referencedRelation: "money_category_rule_runs"
            referencedColumns: ["id"]
          },
        ]
      }
      money_category_rule_runs: {
        Row: {
          created_at: string
          final_category_id: string | null
          id: string
          line_item_id: string
          llm_tokens_completion: number | null
          llm_tokens_prompt: number | null
          person_id: string
          saved: boolean
          starting_category_id: string | null
          transaction_id: string
          trigger_source: string
          triggered_by_user_id: string | null
        }
        Insert: {
          created_at?: string
          final_category_id?: string | null
          id?: string
          line_item_id: string
          llm_tokens_completion?: number | null
          llm_tokens_prompt?: number | null
          person_id: string
          saved?: boolean
          starting_category_id?: string | null
          transaction_id: string
          trigger_source: string
          triggered_by_user_id?: string | null
        }
        Update: {
          created_at?: string
          final_category_id?: string | null
          id?: string
          line_item_id?: string
          llm_tokens_completion?: number | null
          llm_tokens_prompt?: number | null
          person_id?: string
          saved?: boolean
          starting_category_id?: string | null
          transaction_id?: string
          trigger_source?: string
          triggered_by_user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "money_category_rule_runs_final_category_id_fkey"
            columns: ["final_category_id"]
            isOneToOne: false
            referencedRelation: "money_categories"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "money_category_rule_runs_line_item_id_fkey"
            columns: ["line_item_id"]
            isOneToOne: false
            referencedRelation: "money_line_items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "money_category_rule_runs_person_id_fkey"
            columns: ["person_id"]
            isOneToOne: false
            referencedRelation: "persons"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "money_category_rule_runs_starting_category_id_fkey"
            columns: ["starting_category_id"]
            isOneToOne: false
            referencedRelation: "money_categories"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "money_category_rule_runs_transaction_id_fkey"
            columns: ["transaction_id"]
            isOneToOne: false
            referencedRelation: "money_transactions"
            referencedColumns: ["id"]
          },
        ]
      }
      money_category_rules: {
        Row: {
          config: Json
          created_at: string
          created_by: string | null
          description: string | null
          enabled: boolean
          filters: Json
          id: string
          match_mode: string
          name: string
          person_id: string
          rule_kind: Database["public"]["Enums"]["money_rule_kind"]
          scope_filter: string
          sort_order: number
          stop_processing: boolean
          target_category_id: string | null
          updated_at: string
        }
        Insert: {
          config?: Json
          created_at?: string
          created_by?: string | null
          description?: string | null
          enabled?: boolean
          filters?: Json
          id?: string
          match_mode?: string
          name: string
          person_id: string
          rule_kind: Database["public"]["Enums"]["money_rule_kind"]
          scope_filter?: string
          sort_order: number
          stop_processing?: boolean
          target_category_id?: string | null
          updated_at?: string
        }
        Update: {
          config?: Json
          created_at?: string
          created_by?: string | null
          description?: string | null
          enabled?: boolean
          filters?: Json
          id?: string
          match_mode?: string
          name?: string
          person_id?: string
          rule_kind?: Database["public"]["Enums"]["money_rule_kind"]
          scope_filter?: string
          sort_order?: number
          stop_processing?: boolean
          target_category_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "money_category_rules_person_id_fkey"
            columns: ["person_id"]
            isOneToOne: false
            referencedRelation: "persons"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "money_category_rules_target_category_id_fkey"
            columns: ["target_category_id"]
            isOneToOne: false
            referencedRelation: "money_categories"
            referencedColumns: ["id"]
          },
        ]
      }
      money_fx_rates: {
        Row: {
          base_currency: string
          created_at: string
          quote_currency: string
          rate: number
          rate_date: string
          updated_at: string
        }
        Insert: {
          base_currency: string
          created_at?: string
          quote_currency: string
          rate: number
          rate_date: string
          updated_at?: string
        }
        Update: {
          base_currency?: string
          created_at?: string
          quote_currency?: string
          rate?: number
          rate_date?: string
          updated_at?: string
        }
        Relationships: []
      }
      money_import_batch_brand_resolutions: {
        Row: {
          base_color: string | null
          base_text_color: string | null
          batch_id: string
          created_at: string
          id: string
          logo_url: string | null
          selected_action: string
          selected_brand_id: string | null
          source: string
          source_key: string
          source_name: string
          suggested_brand_id: string | null
          suggested_confidence: number
          suggested_reason: string | null
          updated_at: string
          website_url: string | null
        }
        Insert: {
          base_color?: string | null
          base_text_color?: string | null
          batch_id: string
          created_at?: string
          id?: string
          logo_url?: string | null
          selected_action: string
          selected_brand_id?: string | null
          source: string
          source_key: string
          source_name: string
          suggested_brand_id?: string | null
          suggested_confidence?: number
          suggested_reason?: string | null
          updated_at?: string
          website_url?: string | null
        }
        Update: {
          base_color?: string | null
          base_text_color?: string | null
          batch_id?: string
          created_at?: string
          id?: string
          logo_url?: string | null
          selected_action?: string
          selected_brand_id?: string | null
          source?: string
          source_key?: string
          source_name?: string
          suggested_brand_id?: string | null
          suggested_confidence?: number
          suggested_reason?: string | null
          updated_at?: string
          website_url?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "money_import_batch_brand_resolutions_batch_id_fkey"
            columns: ["batch_id"]
            isOneToOne: false
            referencedRelation: "money_import_batches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "money_import_batch_brand_resolutions_selected_brand_id_fkey"
            columns: ["selected_brand_id"]
            isOneToOne: false
            referencedRelation: "money_transaction_brands"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "money_import_batch_brand_resolutions_suggested_brand_id_fkey"
            columns: ["suggested_brand_id"]
            isOneToOne: false
            referencedRelation: "money_transaction_brands"
            referencedColumns: ["id"]
          },
        ]
      }
      money_import_batch_rows: {
        Row: {
          batch_id: string
          created_at: string
          id: string
          line_item_id: string | null
          message: string | null
          parent_row_id: string | null
          payload: Json | null
          receipt_enrichment_status: string | null
          receipt_request_key: string | null
          row_kind: string
          source_line_index: number | null
          source_row_index: number
          status: string
          transaction_id: string | null
        }
        Insert: {
          batch_id: string
          created_at?: string
          id?: string
          line_item_id?: string | null
          message?: string | null
          parent_row_id?: string | null
          payload?: Json | null
          receipt_enrichment_status?: string | null
          receipt_request_key?: string | null
          row_kind: string
          source_line_index?: number | null
          source_row_index: number
          status: string
          transaction_id?: string | null
        }
        Update: {
          batch_id?: string
          created_at?: string
          id?: string
          line_item_id?: string | null
          message?: string | null
          parent_row_id?: string | null
          payload?: Json | null
          receipt_enrichment_status?: string | null
          receipt_request_key?: string | null
          row_kind?: string
          source_line_index?: number | null
          source_row_index?: number
          status?: string
          transaction_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "money_import_batch_rows_batch_id_fkey"
            columns: ["batch_id"]
            isOneToOne: false
            referencedRelation: "money_import_batches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "money_import_batch_rows_line_item_id_fkey"
            columns: ["line_item_id"]
            isOneToOne: false
            referencedRelation: "money_line_items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "money_import_batch_rows_parent_row_id_fkey"
            columns: ["parent_row_id"]
            isOneToOne: false
            referencedRelation: "money_import_batch_rows"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "money_import_batch_rows_transaction_id_fkey"
            columns: ["transaction_id"]
            isOneToOne: false
            referencedRelation: "money_transactions"
            referencedColumns: ["id"]
          },
        ]
      }
      money_import_batches: {
        Row: {
          completed_at: string | null
          created_at: string
          error_count: number
          file_path: string | null
          id: string
          import_type: string
          inserted_count: number
          meta: Json | null
          parsed_through_at: string | null
          parsed_transactions_count: number
          payer_person_id: string
          session_id: string | null
          skipped_count: number
          source: string
          status: string
          window_from: string | null
          window_to: string | null
        }
        Insert: {
          completed_at?: string | null
          created_at?: string
          error_count?: number
          file_path?: string | null
          id?: string
          import_type?: string
          inserted_count?: number
          meta?: Json | null
          parsed_through_at?: string | null
          parsed_transactions_count?: number
          payer_person_id: string
          session_id?: string | null
          skipped_count?: number
          source: string
          status?: string
          window_from?: string | null
          window_to?: string | null
        }
        Update: {
          completed_at?: string | null
          created_at?: string
          error_count?: number
          file_path?: string | null
          id?: string
          import_type?: string
          inserted_count?: number
          meta?: Json | null
          parsed_through_at?: string | null
          parsed_transactions_count?: number
          payer_person_id?: string
          session_id?: string | null
          skipped_count?: number
          source?: string
          status?: string
          window_from?: string | null
          window_to?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "money_import_batches_payer_person_id_fkey"
            columns: ["payer_person_id"]
            isOneToOne: false
            referencedRelation: "persons"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "money_import_batches_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: false
            referencedRelation: "money_import_sessions"
            referencedColumns: ["id"]
          },
        ]
      }
      money_import_grants: {
        Row: {
          allowed_sources: string[]
          created_at: string
          created_by_auth_user_id: string
          expires_at: string | null
          id: string
          label: string
          last_used_at: string | null
          person_id: string
          revoked_at: string | null
          token_hash: string
          updated_at: string
        }
        Insert: {
          allowed_sources?: string[]
          created_at?: string
          created_by_auth_user_id?: string
          expires_at?: string | null
          id?: string
          label: string
          last_used_at?: string | null
          person_id: string
          revoked_at?: string | null
          token_hash: string
          updated_at?: string
        }
        Update: {
          allowed_sources?: string[]
          created_at?: string
          created_by_auth_user_id?: string
          expires_at?: string | null
          id?: string
          label?: string
          last_used_at?: string | null
          person_id?: string
          revoked_at?: string | null
          token_hash?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "money_import_grants_person_id_fkey"
            columns: ["person_id"]
            isOneToOne: false
            referencedRelation: "persons"
            referencedColumns: ["id"]
          },
        ]
      }
      money_import_sessions: {
        Row: {
          batch_id: string | null
          created_at: string
          created_by_auth_user_id: string
          expires_at: string
          grant_id: string | null
          id: string
          meta: Json | null
          payer_person_id: string
          revoked_at: string | null
          source: string
          status: string
          token_hash: string
          updated_at: string
          window_from: string | null
          window_to: string | null
        }
        Insert: {
          batch_id?: string | null
          created_at?: string
          created_by_auth_user_id: string
          expires_at: string
          grant_id?: string | null
          id?: string
          meta?: Json | null
          payer_person_id: string
          revoked_at?: string | null
          source: string
          status?: string
          token_hash: string
          updated_at?: string
          window_from?: string | null
          window_to?: string | null
        }
        Update: {
          batch_id?: string | null
          created_at?: string
          created_by_auth_user_id?: string
          expires_at?: string
          grant_id?: string | null
          id?: string
          meta?: Json | null
          payer_person_id?: string
          revoked_at?: string | null
          source?: string
          status?: string
          token_hash?: string
          updated_at?: string
          window_from?: string | null
          window_to?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "money_import_sessions_batch_id_fkey"
            columns: ["batch_id"]
            isOneToOne: false
            referencedRelation: "money_import_batches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "money_import_sessions_grant_id_fkey"
            columns: ["grant_id"]
            isOneToOne: false
            referencedRelation: "money_import_grants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "money_import_sessions_payer_person_id_fkey"
            columns: ["payer_person_id"]
            isOneToOne: false
            referencedRelation: "persons"
            referencedColumns: ["id"]
          },
        ]
      }
      money_line_items: {
        Row: {
          amount: number
          assignment_confidence: number | null
          assignment_method: Database["public"]["Enums"]["money_assignment_method"]
          assignment_rule_id: string | null
          beneficiary_person_id: string | null
          category_assigned_at: string | null
          category_id: string | null
          category_locked_by_user: boolean
          created_at: string
          id: string
          import_hash: string | null
          is_placeholder: boolean
          last_category_rule_id: string | null
          last_category_rule_run_id: string | null
          line_status: Database["public"]["Enums"]["money_line_status"]
          quantity: number | null
          raw_payload: Json | null
          related_line_item_id: string | null
          title: string
          transaction_id: string
          unit: string | null
          updated_at: string
        }
        Insert: {
          amount: number
          assignment_confidence?: number | null
          assignment_method?: Database["public"]["Enums"]["money_assignment_method"]
          assignment_rule_id?: string | null
          beneficiary_person_id?: string | null
          category_assigned_at?: string | null
          category_id?: string | null
          category_locked_by_user?: boolean
          created_at?: string
          id?: string
          import_hash?: string | null
          is_placeholder?: boolean
          last_category_rule_id?: string | null
          last_category_rule_run_id?: string | null
          line_status?: Database["public"]["Enums"]["money_line_status"]
          quantity?: number | null
          raw_payload?: Json | null
          related_line_item_id?: string | null
          title: string
          transaction_id: string
          unit?: string | null
          updated_at?: string
        }
        Update: {
          amount?: number
          assignment_confidence?: number | null
          assignment_method?: Database["public"]["Enums"]["money_assignment_method"]
          assignment_rule_id?: string | null
          beneficiary_person_id?: string | null
          category_assigned_at?: string | null
          category_id?: string | null
          category_locked_by_user?: boolean
          created_at?: string
          id?: string
          import_hash?: string | null
          is_placeholder?: boolean
          last_category_rule_id?: string | null
          last_category_rule_run_id?: string | null
          line_status?: Database["public"]["Enums"]["money_line_status"]
          quantity?: number | null
          raw_payload?: Json | null
          related_line_item_id?: string | null
          title?: string
          transaction_id?: string
          unit?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "money_line_items_beneficiary_person_id_fkey"
            columns: ["beneficiary_person_id"]
            isOneToOne: false
            referencedRelation: "persons"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "money_line_items_category_id_fkey"
            columns: ["category_id"]
            isOneToOne: false
            referencedRelation: "money_categories"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "money_line_items_last_category_rule_id_fkey"
            columns: ["last_category_rule_id"]
            isOneToOne: false
            referencedRelation: "money_category_rules"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "money_line_items_last_category_rule_run_id_fkey"
            columns: ["last_category_rule_run_id"]
            isOneToOne: false
            referencedRelation: "money_category_rule_runs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "money_line_items_related_line_item_id_fkey"
            columns: ["related_line_item_id"]
            isOneToOne: false
            referencedRelation: "money_line_items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "money_line_items_transaction_id_fkey"
            columns: ["transaction_id"]
            isOneToOne: false
            referencedRelation: "money_transactions"
            referencedColumns: ["id"]
          },
        ]
      }
      money_mcc_canonical_category_map: {
        Row: {
          canonical_category_id: string | null
          canonical_system_key: string
          created_at: string
          description: string | null
          mcc: string
        }
        Insert: {
          canonical_category_id?: string | null
          canonical_system_key: string
          created_at?: string
          description?: string | null
          mcc: string
        }
        Update: {
          canonical_category_id?: string | null
          canonical_system_key?: string
          created_at?: string
          description?: string | null
          mcc?: string
        }
        Relationships: [
          {
            foreignKeyName: "money_mcc_canonical_category_map_canonical_category_id_fkey"
            columns: ["canonical_category_id"]
            isOneToOne: false
            referencedRelation: "money_categories"
            referencedColumns: ["id"]
          },
        ]
      }
      money_transaction_brand_aliases: {
        Row: {
          base_color: string | null
          base_text_color: string | null
          brand_id: string
          created_at: string
          id: string
          logo_url: string | null
          source: string
          source_key: string
          source_name: string
          updated_at: string
          website_url: string | null
        }
        Insert: {
          base_color?: string | null
          base_text_color?: string | null
          brand_id: string
          created_at?: string
          id?: string
          logo_url?: string | null
          source: string
          source_key: string
          source_name: string
          updated_at?: string
          website_url?: string | null
        }
        Update: {
          base_color?: string | null
          base_text_color?: string | null
          brand_id?: string
          created_at?: string
          id?: string
          logo_url?: string | null
          source?: string
          source_key?: string
          source_name?: string
          updated_at?: string
          website_url?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "money_transaction_brand_aliases_brand_id_fkey"
            columns: ["brand_id"]
            isOneToOne: false
            referencedRelation: "money_transaction_brands"
            referencedColumns: ["id"]
          },
        ]
      }
      money_transaction_brands: {
        Row: {
          base_color: string | null
          base_text_color: string | null
          created_at: string
          id: string
          logo_url: string | null
          name: string
          slug: string
          updated_at: string
          website_url: string | null
        }
        Insert: {
          base_color?: string | null
          base_text_color?: string | null
          created_at?: string
          id?: string
          logo_url?: string | null
          name: string
          slug: string
          updated_at?: string
          website_url?: string | null
        }
        Update: {
          base_color?: string | null
          base_text_color?: string | null
          created_at?: string
          id?: string
          logo_url?: string | null
          name?: string
          slug?: string
          updated_at?: string
          website_url?: string | null
        }
        Relationships: []
      }
      money_transaction_edit_audits: {
        Row: {
          after_snapshot: Json
          before_snapshot: Json
          created_at: string
          edited_by_auth_user_id: string | null
          entity_id: string
          entity_kind: string
          id: string
          transaction_id: string
        }
        Insert: {
          after_snapshot: Json
          before_snapshot: Json
          created_at?: string
          edited_by_auth_user_id?: string | null
          entity_id: string
          entity_kind: string
          id?: string
          transaction_id: string
        }
        Update: {
          after_snapshot?: Json
          before_snapshot?: Json
          created_at?: string
          edited_by_auth_user_id?: string | null
          entity_id?: string
          entity_kind?: string
          id?: string
          transaction_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "money_transaction_edit_audits_transaction_id_fkey"
            columns: ["transaction_id"]
            isOneToOne: false
            referencedRelation: "money_transactions"
            referencedColumns: ["id"]
          },
        ]
      }
      money_transactions: {
        Row: {
          account_id: string
          amount: number
          brand_id: string | null
          card_id: string | null
          cashback_amount: number | null
          cashback_currency: string | null
          comment: string | null
          created_at: string
          currency: string
          dedupe_hash: string | null
          external_id: string | null
          id: string
          is_transfer: boolean
          mcc: string | null
          merchant_name: string | null
          operation_icon_url: string | null
          payer_person_id: string
          posted_at: string
          raw_payload: Json | null
          receipt_enrichment_status: string | null
          receipt_request_key: string | null
          source: string
          source_category_id: string | null
          source_category_name: string | null
          source_comment: string | null
          status: Database["public"]["Enums"]["money_transaction_status"]
          transaction_type: Database["public"]["Enums"]["money_transaction_type"]
          transfer_group_id: string | null
          updated_at: string
        }
        Insert: {
          account_id: string
          amount: number
          brand_id?: string | null
          card_id?: string | null
          cashback_amount?: number | null
          cashback_currency?: string | null
          comment?: string | null
          created_at?: string
          currency: string
          dedupe_hash?: string | null
          external_id?: string | null
          id?: string
          is_transfer?: boolean
          mcc?: string | null
          merchant_name?: string | null
          operation_icon_url?: string | null
          payer_person_id: string
          posted_at: string
          raw_payload?: Json | null
          receipt_enrichment_status?: string | null
          receipt_request_key?: string | null
          source?: string
          source_category_id?: string | null
          source_category_name?: string | null
          source_comment?: string | null
          status?: Database["public"]["Enums"]["money_transaction_status"]
          transaction_type: Database["public"]["Enums"]["money_transaction_type"]
          transfer_group_id?: string | null
          updated_at?: string
        }
        Update: {
          account_id?: string
          amount?: number
          brand_id?: string | null
          card_id?: string | null
          cashback_amount?: number | null
          cashback_currency?: string | null
          comment?: string | null
          created_at?: string
          currency?: string
          dedupe_hash?: string | null
          external_id?: string | null
          id?: string
          is_transfer?: boolean
          mcc?: string | null
          merchant_name?: string | null
          operation_icon_url?: string | null
          payer_person_id?: string
          posted_at?: string
          raw_payload?: Json | null
          receipt_enrichment_status?: string | null
          receipt_request_key?: string | null
          source?: string
          source_category_id?: string | null
          source_category_name?: string | null
          source_comment?: string | null
          status?: Database["public"]["Enums"]["money_transaction_status"]
          transaction_type?: Database["public"]["Enums"]["money_transaction_type"]
          transfer_group_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "money_transactions_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "money_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "money_transactions_brand_id_fkey"
            columns: ["brand_id"]
            isOneToOne: false
            referencedRelation: "money_transaction_brands"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "money_transactions_card_id_fkey"
            columns: ["card_id"]
            isOneToOne: false
            referencedRelation: "money_cards"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "money_transactions_payer_person_id_fkey"
            columns: ["payer_person_id"]
            isOneToOne: false
            referencedRelation: "persons"
            referencedColumns: ["id"]
          },
        ]
      }
      money_transfer_self_aliases: {
        Row: {
          alias: string
          created_at: string
          id: string
          normalized_alias: string
          person_id: string
          updated_at: string
        }
        Insert: {
          alias: string
          created_at?: string
          id?: string
          normalized_alias: string
          person_id: string
          updated_at?: string
        }
        Update: {
          alias?: string
          created_at?: string
          id?: string
          normalized_alias?: string
          person_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "money_transfer_self_aliases_person_id_fkey"
            columns: ["person_id"]
            isOneToOne: false
            referencedRelation: "persons"
            referencedColumns: ["id"]
          },
        ]
      }
      notification_digests: {
        Row: {
          auth_user_id: string
          created_at: string
          id: string
          payload_json: Json
          person_id: string | null
          scheduled_at: string
          sent_at: string | null
          type: string
          window_end: string | null
          window_start: string | null
        }
        Insert: {
          auth_user_id: string
          created_at?: string
          id?: string
          payload_json: Json
          person_id?: string | null
          scheduled_at: string
          sent_at?: string | null
          type: string
          window_end?: string | null
          window_start?: string | null
        }
        Update: {
          auth_user_id?: string
          created_at?: string
          id?: string
          payload_json?: Json
          person_id?: string | null
          scheduled_at?: string
          sent_at?: string | null
          type?: string
          window_end?: string | null
          window_start?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "notification_digests_person_id_fkey"
            columns: ["person_id"]
            isOneToOne: false
            referencedRelation: "persons"
            referencedColumns: ["id"]
          },
        ]
      }
      notification_routing: {
        Row: {
          created_at: string
          custom_prefix: string | null
          enabled: boolean
          id: string
          person_id: string
          recipient_user_id: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          custom_prefix?: string | null
          enabled?: boolean
          id?: string
          person_id: string
          recipient_user_id: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          custom_prefix?: string | null
          enabled?: boolean
          id?: string
          person_id?: string
          recipient_user_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "notification_routing_person_id_fkey"
            columns: ["person_id"]
            isOneToOne: false
            referencedRelation: "persons"
            referencedColumns: ["id"]
          },
        ]
      }
      observation_catalog: {
        Row: {
          accepted_units: Json
          canonical_unit: string
          created_at: string
          default_ref_high: number | null
          default_ref_low: number | null
          id: string
          name_en: string
          name_ru: string
          notes: string | null
          obs_code: string
          synonyms_en: string[]
          synonyms_ru: string[]
          updated_at: string
        }
        Insert: {
          accepted_units?: Json
          canonical_unit: string
          created_at?: string
          default_ref_high?: number | null
          default_ref_low?: number | null
          id?: string
          name_en: string
          name_ru: string
          notes?: string | null
          obs_code: string
          synonyms_en?: string[]
          synonyms_ru?: string[]
          updated_at?: string
        }
        Update: {
          accepted_units?: Json
          canonical_unit?: string
          created_at?: string
          default_ref_high?: number | null
          default_ref_low?: number | null
          id?: string
          name_en?: string
          name_ru?: string
          notes?: string | null
          obs_code?: string
          synonyms_en?: string[]
          synonyms_ru?: string[]
          updated_at?: string
        }
        Relationships: []
      }
      persons: {
        Row: {
          auth_user_id: string | null
          birthday: string | null
          breed: string | null
          created_at: string
          id: string
          kind: string
          name: string
          notes: string | null
          sex: string | null
          species: string | null
          updated_at: string
        }
        Insert: {
          auth_user_id?: string | null
          birthday?: string | null
          breed?: string | null
          created_at?: string
          id?: string
          kind: string
          name: string
          notes?: string | null
          sex?: string | null
          species?: string | null
          updated_at?: string
        }
        Update: {
          auth_user_id?: string | null
          birthday?: string | null
          breed?: string | null
          created_at?: string
          id?: string
          kind?: string
          name?: string
          notes?: string | null
          sex?: string | null
          species?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      push_subscriptions: {
        Row: {
          auth: string
          auth_user_id: string
          created_at: string
          endpoint: string
          id: string
          p256dh: string
        }
        Insert: {
          auth: string
          auth_user_id: string
          created_at?: string
          endpoint: string
          id?: string
          p256dh: string
        }
        Update: {
          auth?: string
          auth_user_id?: string
          created_at?: string
          endpoint?: string
          id?: string
          p256dh?: string
        }
        Relationships: []
      }
      record_attachments: {
        Row: {
          content_sha256: string | null
          created_at: string
          file_size: number | null
          id: string
          mime_type: string
          original_filename: string
          record_id: string
          sort_order: number
          storage_path: string
        }
        Insert: {
          content_sha256?: string | null
          created_at?: string
          file_size?: number | null
          id?: string
          mime_type: string
          original_filename: string
          record_id: string
          sort_order?: number
          storage_path: string
        }
        Update: {
          content_sha256?: string | null
          created_at?: string
          file_size?: number | null
          id?: string
          mime_type?: string
          original_filename?: string
          record_id?: string
          sort_order?: number
          storage_path?: string
        }
        Relationships: [
          {
            foreignKeyName: "record_attachments_record_id_fkey"
            columns: ["record_id"]
            isOneToOne: false
            referencedRelation: "medical_records"
            referencedColumns: ["id"]
          },
        ]
      }
      record_extraction_issues: {
        Row: {
          applied_fallback: string | null
          created_at: string
          detail: string | null
          entity_kind: string
          entity_label: string | null
          field: string | null
          id: string
          received: string | null
          record_id: string
          resolution: string
        }
        Insert: {
          applied_fallback?: string | null
          created_at?: string
          detail?: string | null
          entity_kind: string
          entity_label?: string | null
          field?: string | null
          id?: string
          received?: string | null
          record_id: string
          resolution: string
        }
        Update: {
          applied_fallback?: string | null
          created_at?: string
          detail?: string | null
          entity_kind?: string
          entity_label?: string | null
          field?: string | null
          id?: string
          received?: string | null
          record_id?: string
          resolution?: string
        }
        Relationships: [
          {
            foreignKeyName: "record_extraction_issues_record_id_fkey"
            columns: ["record_id"]
            isOneToOne: false
            referencedRelation: "medical_records"
            referencedColumns: ["id"]
          },
        ]
      }
      record_findings: {
        Row: {
          body_site_id: string | null
          body_site_text: string | null
          confidence: number | null
          count: number | null
          created_at: string
          description: string | null
          finding_code: string | null
          finding_date: string | null
          finding_type_id: string | null
          finding_type_text: string
          histology: string | null
          id: string
          is_llm_extracted: boolean
          is_user_verified: boolean
          laterality: string
          morphology: string | null
          person_id: string
          record_id: string
          resolution_status: string
          severity: string
          site_code: string | null
          size_mm: number | null
          source_anchor: string
          updated_at: string
        }
        Insert: {
          body_site_id?: string | null
          body_site_text?: string | null
          confidence?: number | null
          count?: number | null
          created_at?: string
          description?: string | null
          finding_code?: string | null
          finding_date?: string | null
          finding_type_id?: string | null
          finding_type_text: string
          histology?: string | null
          id?: string
          is_llm_extracted?: boolean
          is_user_verified?: boolean
          laterality?: string
          morphology?: string | null
          person_id: string
          record_id: string
          resolution_status?: string
          severity?: string
          site_code?: string | null
          size_mm?: number | null
          source_anchor: string
          updated_at?: string
        }
        Update: {
          body_site_id?: string | null
          body_site_text?: string | null
          confidence?: number | null
          count?: number | null
          created_at?: string
          description?: string | null
          finding_code?: string | null
          finding_date?: string | null
          finding_type_id?: string | null
          finding_type_text?: string
          histology?: string | null
          id?: string
          is_llm_extracted?: boolean
          is_user_verified?: boolean
          laterality?: string
          morphology?: string | null
          person_id?: string
          record_id?: string
          resolution_status?: string
          severity?: string
          site_code?: string | null
          size_mm?: number | null
          source_anchor?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "record_findings_body_site_id_fkey"
            columns: ["body_site_id"]
            isOneToOne: false
            referencedRelation: "body_site_catalog"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "record_findings_finding_type_id_fkey"
            columns: ["finding_type_id"]
            isOneToOne: false
            referencedRelation: "finding_type_catalog"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "record_findings_person_id_fkey"
            columns: ["person_id"]
            isOneToOne: false
            referencedRelation: "persons"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "record_findings_record_id_fkey"
            columns: ["record_id"]
            isOneToOne: false
            referencedRelation: "medical_records"
            referencedColumns: ["id"]
          },
        ]
      }
      record_observations: {
        Row: {
          catalog_id: string | null
          confidence: number | null
          created_at: string
          id: string
          is_applied: boolean
          is_llm_extracted: boolean
          is_user_verified: boolean
          obs_code: string | null
          obs_name: string
          record_id: string
          ref_range_high: number | null
          ref_range_high_canonical: number | null
          ref_range_low: number | null
          ref_range_low_canonical: number | null
          ref_range_text: string | null
          status: string | null
          unit: string | null
          unit_canonical: string | null
          updated_at: string
          value_canonical: number | null
          value_numeric: number | null
          value_text: string | null
        }
        Insert: {
          catalog_id?: string | null
          confidence?: number | null
          created_at?: string
          id?: string
          is_applied?: boolean
          is_llm_extracted?: boolean
          is_user_verified?: boolean
          obs_code?: string | null
          obs_name: string
          record_id: string
          ref_range_high?: number | null
          ref_range_high_canonical?: number | null
          ref_range_low?: number | null
          ref_range_low_canonical?: number | null
          ref_range_text?: string | null
          status?: string | null
          unit?: string | null
          unit_canonical?: string | null
          updated_at?: string
          value_canonical?: number | null
          value_numeric?: number | null
          value_text?: string | null
        }
        Update: {
          catalog_id?: string | null
          confidence?: number | null
          created_at?: string
          id?: string
          is_applied?: boolean
          is_llm_extracted?: boolean
          is_user_verified?: boolean
          obs_code?: string | null
          obs_name?: string
          record_id?: string
          ref_range_high?: number | null
          ref_range_high_canonical?: number | null
          ref_range_low?: number | null
          ref_range_low_canonical?: number | null
          ref_range_text?: string | null
          status?: string | null
          unit?: string | null
          unit_canonical?: string | null
          updated_at?: string
          value_canonical?: number | null
          value_numeric?: number | null
          value_text?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "record_observations_catalog_id_fkey"
            columns: ["catalog_id"]
            isOneToOne: false
            referencedRelation: "observation_catalog"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "record_observations_record_id_fkey"
            columns: ["record_id"]
            isOneToOne: false
            referencedRelation: "medical_records"
            referencedColumns: ["id"]
          },
        ]
      }
      time_activity: {
        Row: {
          actor_kind: string
          actor_member_id: string | null
          agent_session_id: string | null
          changes: Json
          confirmed_by_member_id: string | null
          context: Json
          draft_id: string | null
          entity_id: string
          entity_type: string
          event_type: string
          group_id: string
          group_kind: string
          id: string
          is_undo: boolean
          occurred_at: string
          quiet: boolean
          redacted_at: string | null
          revision_after: number | null
          seq: number
          system_reason: string | null
          team_id: string | null
          undo_of_id: string | null
          via: string
          workspace_id: string
        }
        Insert: {
          actor_kind: string
          actor_member_id?: string | null
          agent_session_id?: string | null
          changes?: Json
          confirmed_by_member_id?: string | null
          context?: Json
          draft_id?: string | null
          entity_id: string
          entity_type: string
          event_type: string
          group_id?: string
          group_kind?: string
          id?: string
          is_undo?: boolean
          occurred_at?: string
          quiet?: boolean
          redacted_at?: string | null
          revision_after?: number | null
          seq?: never
          system_reason?: string | null
          team_id?: string | null
          undo_of_id?: string | null
          via: string
          workspace_id: string
        }
        Update: {
          actor_kind?: string
          actor_member_id?: string | null
          agent_session_id?: string | null
          changes?: Json
          confirmed_by_member_id?: string | null
          context?: Json
          draft_id?: string | null
          entity_id?: string
          entity_type?: string
          event_type?: string
          group_id?: string
          group_kind?: string
          id?: string
          is_undo?: boolean
          occurred_at?: string
          quiet?: boolean
          redacted_at?: string | null
          revision_after?: number | null
          seq?: never
          system_reason?: string | null
          team_id?: string | null
          undo_of_id?: string | null
          via?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "time_activity_event_type_entity_type_fkey"
            columns: ["event_type", "entity_type"]
            isOneToOne: false
            referencedRelation: "time_event_types"
            referencedColumns: ["code", "entity_type"]
          },
          {
            foreignKeyName: "time_activity_workspace_id_actor_member_id_fkey"
            columns: ["workspace_id", "actor_member_id"]
            isOneToOne: false
            referencedRelation: "time_members"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "time_activity_workspace_id_confirmed_by_member_id_fkey"
            columns: ["workspace_id", "confirmed_by_member_id"]
            isOneToOne: false
            referencedRelation: "time_members"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "time_activity_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "time_workspaces"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "time_activity_workspace_id_team_id_fkey"
            columns: ["workspace_id", "team_id"]
            isOneToOne: false
            referencedRelation: "time_teams"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "time_activity_workspace_id_undo_of_id_fkey"
            columns: ["workspace_id", "undo_of_id"]
            isOneToOne: false
            referencedRelation: "time_activity"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      time_activity_outbox: {
        Row: {
          activity_id: string
          attempts: number
          enqueued_at: string
          last_error: string | null
          processed_at: string | null
          workspace_id: string
        }
        Insert: {
          activity_id: string
          attempts?: number
          enqueued_at?: string
          last_error?: string | null
          processed_at?: string | null
          workspace_id: string
        }
        Update: {
          activity_id?: string
          attempts?: number
          enqueued_at?: string
          last_error?: string | null
          processed_at?: string | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "time_activity_outbox_workspace_id_activity_id_fkey"
            columns: ["workspace_id", "activity_id"]
            isOneToOne: false
            referencedRelation: "time_activity"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      time_agent_grants: {
        Row: {
          agent_member_id: string
          consented_team_id: string | null
          created_at: string
          grant_id: string
          registered_by_member_id: string
          revoke_reason: string | null
          revoked_at: string | null
          revoked_by_member_id: string | null
          scopes: string[]
          sponsor_member_id: string
          workspace_id: string
        }
        Insert: {
          agent_member_id: string
          consented_team_id?: string | null
          created_at?: string
          grant_id: string
          registered_by_member_id: string
          revoke_reason?: string | null
          revoked_at?: string | null
          revoked_by_member_id?: string | null
          scopes: string[]
          sponsor_member_id: string
          workspace_id: string
        }
        Update: {
          agent_member_id?: string
          consented_team_id?: string | null
          created_at?: string
          grant_id?: string
          registered_by_member_id?: string
          revoke_reason?: string | null
          revoked_at?: string | null
          revoked_by_member_id?: string | null
          scopes?: string[]
          sponsor_member_id?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "time_agent_grants_grant_id_fkey"
            columns: ["grant_id"]
            isOneToOne: true
            referencedRelation: "mcp_oauth_grants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "time_agent_grants_workspace_id_agent_member_id_fkey"
            columns: ["workspace_id", "agent_member_id"]
            isOneToOne: false
            referencedRelation: "time_members"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "time_agent_grants_workspace_id_consented_team_id_fkey"
            columns: ["workspace_id", "consented_team_id"]
            isOneToOne: false
            referencedRelation: "time_teams"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "time_agent_grants_workspace_id_registered_by_member_id_fkey"
            columns: ["workspace_id", "registered_by_member_id"]
            isOneToOne: false
            referencedRelation: "time_members"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "time_agent_grants_workspace_id_revoked_by_member_id_fkey"
            columns: ["workspace_id", "revoked_by_member_id"]
            isOneToOne: false
            referencedRelation: "time_members"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "time_agent_grants_workspace_id_sponsor_member_id_fkey"
            columns: ["workspace_id", "sponsor_member_id"]
            isOneToOne: false
            referencedRelation: "time_members"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      time_audit_events: {
        Row: {
          action: string
          actor_kind: string
          actor_member_id: string | null
          after: Json | null
          before: Json | null
          draft_id: string | null
          id: string
          occurred_at: string
          request_id: string
          target_id: string | null
          target_type: string
          via: string
          workspace_id: string
        }
        Insert: {
          action: string
          actor_kind: string
          actor_member_id?: string | null
          after?: Json | null
          before?: Json | null
          draft_id?: string | null
          id?: string
          occurred_at?: string
          request_id?: string
          target_id?: string | null
          target_type: string
          via: string
          workspace_id: string
        }
        Update: {
          action?: string
          actor_kind?: string
          actor_member_id?: string | null
          after?: Json | null
          before?: Json | null
          draft_id?: string | null
          id?: string
          occurred_at?: string
          request_id?: string
          target_id?: string | null
          target_type?: string
          via?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "time_audit_events_workspace_id_actor_member_id_fkey"
            columns: ["workspace_id", "actor_member_id"]
            isOneToOne: false
            referencedRelation: "time_members"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "time_audit_events_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "time_workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      time_calendar_accounts: {
        Row: {
          access_mode: string
          calendar_list_sync_token: string | null
          connected_at: string
          consecutive_failures: number
          granted_scopes: string[]
          id: string
          label: string
          last_attempt_at: string | null
          last_calendar_list_at: string | null
          last_success_at: string | null
          lease_expires_at: string | null
          member_id: string
          next_attempt_at: string
          paused_at: string | null
          provider: string
          provider_account_id: string
          settings: Json
          status: string
          status_detail: string | null
          worker_id: string | null
          workspace_id: string
        }
        Insert: {
          access_mode: string
          calendar_list_sync_token?: string | null
          connected_at?: string
          consecutive_failures?: number
          granted_scopes: string[]
          id?: string
          label: string
          last_attempt_at?: string | null
          last_calendar_list_at?: string | null
          last_success_at?: string | null
          lease_expires_at?: string | null
          member_id: string
          next_attempt_at?: string
          paused_at?: string | null
          provider?: string
          provider_account_id: string
          settings?: Json
          status?: string
          status_detail?: string | null
          worker_id?: string | null
          workspace_id: string
        }
        Update: {
          access_mode?: string
          calendar_list_sync_token?: string | null
          connected_at?: string
          consecutive_failures?: number
          granted_scopes?: string[]
          id?: string
          label?: string
          last_attempt_at?: string | null
          last_calendar_list_at?: string | null
          last_success_at?: string | null
          lease_expires_at?: string | null
          member_id?: string
          next_attempt_at?: string
          paused_at?: string | null
          provider?: string
          provider_account_id?: string
          settings?: Json
          status?: string
          status_detail?: string | null
          worker_id?: string | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "time_calendar_accounts_workspace_id_member_id_fkey"
            columns: ["workspace_id", "member_id"]
            isOneToOne: false
            referencedRelation: "time_members"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      time_calendar_calendars: {
        Row: {
          access_role: string
          account_id: string
          color_index: number
          full_sync_time_min: string | null
          id: string
          is_destination: boolean
          is_primary: boolean
          is_reference: boolean
          last_full_sync_at: string | null
          last_incremental_at: string | null
          member_id: string
          page_token: string | null
          provider_calendar_id: string
          read_enabled: boolean
          remind_for_imported: boolean
          share_mode: string
          state: string
          summary: string
          sync_token: string | null
          team_id: string
          time_zone: string | null
          visible_in_view: boolean
          window_from: string | null
          window_to: string | null
          workspace_id: string
        }
        Insert: {
          access_role: string
          account_id: string
          color_index?: number
          full_sync_time_min?: string | null
          id?: string
          is_destination?: boolean
          is_primary?: boolean
          is_reference?: boolean
          last_full_sync_at?: string | null
          last_incremental_at?: string | null
          member_id: string
          page_token?: string | null
          provider_calendar_id: string
          read_enabled?: boolean
          remind_for_imported?: boolean
          share_mode?: string
          state?: string
          summary: string
          sync_token?: string | null
          team_id: string
          time_zone?: string | null
          visible_in_view?: boolean
          window_from?: string | null
          window_to?: string | null
          workspace_id: string
        }
        Update: {
          access_role?: string
          account_id?: string
          color_index?: number
          full_sync_time_min?: string | null
          id?: string
          is_destination?: boolean
          is_primary?: boolean
          is_reference?: boolean
          last_full_sync_at?: string | null
          last_incremental_at?: string | null
          member_id?: string
          page_token?: string | null
          provider_calendar_id?: string
          read_enabled?: boolean
          remind_for_imported?: boolean
          share_mode?: string
          state?: string
          summary?: string
          sync_token?: string | null
          team_id?: string
          time_zone?: string | null
          visible_in_view?: boolean
          window_from?: string | null
          window_to?: string | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "time_calendar_calendars_workspace_id_member_id_account_id_fkey"
            columns: ["workspace_id", "member_id", "account_id"]
            isOneToOne: false
            referencedRelation: "time_calendar_accounts"
            referencedColumns: ["workspace_id", "member_id", "id"]
          },
          {
            foreignKeyName: "time_calendar_calendars_workspace_id_team_id_fkey"
            columns: ["workspace_id", "team_id"]
            isOneToOne: false
            referencedRelation: "time_teams"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      time_calendar_channels: {
        Row: {
          account_id: string
          calendar_id: string | null
          channel_id: string
          expires_at: string
          last_message_number: number
          last_notification_at: string | null
          registered_at: string
          resource_id: string
          retired_at: string | null
        }
        Insert: {
          account_id: string
          calendar_id?: string | null
          channel_id: string
          expires_at: string
          last_message_number?: number
          last_notification_at?: string | null
          registered_at: string
          resource_id: string
          retired_at?: string | null
        }
        Update: {
          account_id?: string
          calendar_id?: string | null
          channel_id?: string
          expires_at?: string
          last_message_number?: number
          last_notification_at?: string | null
          registered_at?: string
          resource_id?: string
          retired_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "time_calendar_channels_account_id_calendar_id_fkey"
            columns: ["account_id", "calendar_id"]
            isOneToOne: false
            referencedRelation: "time_calendar_calendars"
            referencedColumns: ["account_id", "id"]
          },
          {
            foreignKeyName: "time_calendar_channels_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "time_calendar_accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      time_calendar_credentials: {
        Row: {
          account_id: string
          enc_nonce: string
          issued_at: string
          key_version: number
          refresh_token_enc: string
        }
        Insert: {
          account_id: string
          enc_nonce: string
          issued_at?: string
          key_version: number
          refresh_token_enc: string
        }
        Update: {
          account_id?: string
          enc_nonce?: string
          issued_at?: string
          key_version?: number
          refresh_token_enc?: string
        }
        Relationships: [
          {
            foreignKeyName: "time_calendar_credentials_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: true
            referencedRelation: "time_calendar_accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      time_calendar_events: {
        Row: {
          calendar_id: string
          can_write: boolean
          etag: string | null
          ical_uid: string | null
          id: string
          kind: string
          original_start: string | null
          payload: Json
          provider_event_id: string
          recurring_event_id: string | null
          remote_updated_at: string | null
          snapshot: Json
          status: string
        }
        Insert: {
          calendar_id: string
          can_write?: boolean
          etag?: string | null
          ical_uid?: string | null
          id?: string
          kind: string
          original_start?: string | null
          payload?: Json
          provider_event_id: string
          recurring_event_id?: string | null
          remote_updated_at?: string | null
          snapshot?: Json
          status: string
        }
        Update: {
          calendar_id?: string
          can_write?: boolean
          etag?: string | null
          ical_uid?: string | null
          id?: string
          kind?: string
          original_start?: string | null
          payload?: Json
          provider_event_id?: string
          recurring_event_id?: string | null
          remote_updated_at?: string | null
          snapshot?: Json
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "time_calendar_events_calendar_id_fkey"
            columns: ["calendar_id"]
            isOneToOne: false
            referencedRelation: "time_calendar_calendars"
            referencedColumns: ["id"]
          },
        ]
      }
      time_calendar_ignored: {
        Row: {
          calendar_id: string
          created_at: string
          provider_event_id: string
          scope: string
        }
        Insert: {
          calendar_id: string
          created_at?: string
          provider_event_id: string
          scope: string
        }
        Update: {
          calendar_id?: string
          created_at?: string
          provider_event_id?: string
          scope?: string
        }
        Relationships: [
          {
            foreignKeyName: "time_calendar_ignored_calendar_id_fkey"
            columns: ["calendar_id"]
            isOneToOne: false
            referencedRelation: "time_calendar_calendars"
            referencedColumns: ["id"]
          },
        ]
      }
      time_calendar_links: {
        Row: {
          baseline: Json
          calendar_id: string
          can_write: boolean
          conflict: Json | null
          detached_at: string | null
          detached_reason: string | null
          error_code: string | null
          id: string
          last_pulled_at: string | null
          last_pushed_at: string | null
          local_revision: number | null
          member_id: string
          origin: string
          original_start: string | null
          plan_id: string | null
          provider_event_id: string
          recurring_event_id: string | null
          remote_etag: string | null
          state: string
          workspace_id: string
        }
        Insert: {
          baseline?: Json
          calendar_id: string
          can_write: boolean
          conflict?: Json | null
          detached_at?: string | null
          detached_reason?: string | null
          error_code?: string | null
          id?: string
          last_pulled_at?: string | null
          last_pushed_at?: string | null
          local_revision?: number | null
          member_id: string
          origin: string
          original_start?: string | null
          plan_id?: string | null
          provider_event_id: string
          recurring_event_id?: string | null
          remote_etag?: string | null
          state: string
          workspace_id: string
        }
        Update: {
          baseline?: Json
          calendar_id?: string
          can_write?: boolean
          conflict?: Json | null
          detached_at?: string | null
          detached_reason?: string | null
          error_code?: string | null
          id?: string
          last_pulled_at?: string | null
          last_pushed_at?: string | null
          local_revision?: number | null
          member_id?: string
          origin?: string
          original_start?: string | null
          plan_id?: string | null
          provider_event_id?: string
          recurring_event_id?: string | null
          remote_etag?: string | null
          state?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "time_calendar_links_plan_id_fkey"
            columns: ["plan_id"]
            isOneToOne: true
            referencedRelation: "time_plans"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "time_calendar_links_workspace_id_member_id_calendar_id_fkey"
            columns: ["workspace_id", "member_id", "calendar_id"]
            isOneToOne: false
            referencedRelation: "time_calendar_calendars"
            referencedColumns: ["workspace_id", "member_id", "id"]
          },
        ]
      }
      time_calendar_oauth_states: {
        Row: {
          access_mode: string
          account_id: string | null
          auth_user_id: string
          consumed_at: string | null
          expires_at: string
          id: string
          member_id: string
          pkce_verifier: string | null
          session_id: string
          state_hash: string
          workspace_id: string
        }
        Insert: {
          access_mode: string
          account_id?: string | null
          auth_user_id: string
          consumed_at?: string | null
          expires_at?: string
          id?: string
          member_id: string
          pkce_verifier?: string | null
          session_id: string
          state_hash: string
          workspace_id: string
        }
        Update: {
          access_mode?: string
          account_id?: string | null
          auth_user_id?: string
          consumed_at?: string | null
          expires_at?: string
          id?: string
          member_id?: string
          pkce_verifier?: string | null
          session_id?: string
          state_hash?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "time_calendar_oauth_states_workspace_id_member_id_account__fkey"
            columns: ["workspace_id", "member_id", "account_id"]
            isOneToOne: false
            referencedRelation: "time_calendar_accounts"
            referencedColumns: ["workspace_id", "member_id", "id"]
          },
          {
            foreignKeyName: "time_calendar_oauth_states_workspace_id_member_id_fkey"
            columns: ["workspace_id", "member_id"]
            isOneToOne: false
            referencedRelation: "time_members"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      time_calendar_outbox: {
        Row: {
          account_id: string
          attempts: number
          created_at: string
          delete_etag: string | null
          done_at: string | null
          id: string
          last_error_code: string | null
          link_id: string
          local_revision: number | null
          next_attempt_at: string
          op: string
          payload: Json
          send_updates: string
          status: string
          worker_id: string | null
        }
        Insert: {
          account_id: string
          attempts?: number
          created_at?: string
          delete_etag?: string | null
          done_at?: string | null
          id?: string
          last_error_code?: string | null
          link_id: string
          local_revision?: number | null
          next_attempt_at?: string
          op: string
          payload?: Json
          send_updates?: string
          status?: string
          worker_id?: string | null
        }
        Update: {
          account_id?: string
          attempts?: number
          created_at?: string
          delete_etag?: string | null
          done_at?: string | null
          id?: string
          last_error_code?: string | null
          link_id?: string
          local_revision?: number | null
          next_attempt_at?: string
          op?: string
          payload?: Json
          send_updates?: string
          status?: string
          worker_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "time_calendar_outbox_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "time_calendar_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "time_calendar_outbox_link_id_fkey"
            columns: ["link_id"]
            isOneToOne: false
            referencedRelation: "time_calendar_links"
            referencedColumns: ["id"]
          },
        ]
      }
      time_calendar_pending_deletions: {
        Row: {
          calendar_id: string
          event: Json
          held: boolean
          provider_event_id: string
        }
        Insert: {
          calendar_id: string
          event: Json
          held?: boolean
          provider_event_id: string
        }
        Update: {
          calendar_id?: string
          event?: Json
          held?: boolean
          provider_event_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "time_calendar_pending_deletions_calendar_id_fkey"
            columns: ["calendar_id"]
            isOneToOne: false
            referencedRelation: "time_calendar_calendars"
            referencedColumns: ["id"]
          },
        ]
      }
      time_calendar_range_requests: {
        Row: {
          calendar_id: string
          completed_at: string | null
          days: unknown
          id: string
          member_time_zone: string
          page_token: string | null
          requested_at: string
        }
        Insert: {
          calendar_id: string
          completed_at?: string | null
          days: unknown
          id?: string
          member_time_zone: string
          page_token?: string | null
          requested_at?: string
        }
        Update: {
          calendar_id?: string
          completed_at?: string | null
          days?: unknown
          id?: string
          member_time_zone?: string
          page_token?: string | null
          requested_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "time_calendar_range_requests_calendar_id_fkey"
            columns: ["calendar_id"]
            isOneToOne: false
            referencedRelation: "time_calendar_calendars"
            referencedColumns: ["id"]
          },
        ]
      }
      time_calendar_sync_log: {
        Row: {
          account_id: string
          at: string
          error_code: string | null
          id: number
          result: string
        }
        Insert: {
          account_id: string
          at?: string
          error_code?: string | null
          id?: never
          result: string
        }
        Update: {
          account_id?: string
          at?: string
          error_code?: string | null
          id?: never
          result?: string
        }
        Relationships: [
          {
            foreignKeyName: "time_calendar_sync_log_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "time_calendar_accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      time_directions: {
        Row: {
          closed_at: string | null
          color_index: number
          created_at: string
          created_by: string | null
          deleted_at: string | null
          id: string
          name: string
          parent_id: string | null
          project_id: string
          revision: number
          sort_order: number
          updated_at: string
          updated_by: string | null
          workspace_id: string
        }
        Insert: {
          closed_at?: string | null
          color_index?: number
          created_at?: string
          created_by?: string | null
          deleted_at?: string | null
          id?: string
          name: string
          parent_id?: string | null
          project_id: string
          revision?: number
          sort_order?: number
          updated_at?: string
          updated_by?: string | null
          workspace_id: string
        }
        Update: {
          closed_at?: string | null
          color_index?: number
          created_at?: string
          created_by?: string | null
          deleted_at?: string | null
          id?: string
          name?: string
          parent_id?: string | null
          project_id?: string
          revision?: number
          sort_order?: number
          updated_at?: string
          updated_by?: string | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "time_catalog_directions_parent_fk"
            columns: ["workspace_id", "project_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "time_directions"
            referencedColumns: ["workspace_id", "project_id", "id"]
          },
          {
            foreignKeyName: "time_catalog_directions_project_fk"
            columns: ["workspace_id", "project_id"]
            isOneToOne: false
            referencedRelation: "time_projects"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "time_directions_created_by_catalog"
            columns: ["workspace_id", "created_by"]
            isOneToOne: false
            referencedRelation: "time_members"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "time_directions_updated_by_catalog"
            columns: ["workspace_id", "updated_by"]
            isOneToOne: false
            referencedRelation: "time_members"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      time_draft_apply_contexts: {
        Row: {
          agent_member_id: string
          confirmer_member_id: string
          draft_id: string
          group_id: string
          transaction_id: unknown
          workspace_id: string
        }
        Insert: {
          agent_member_id: string
          confirmer_member_id: string
          draft_id: string
          group_id: string
          transaction_id: unknown
          workspace_id: string
        }
        Update: {
          agent_member_id?: string
          confirmer_member_id?: string
          draft_id?: string
          group_id?: string
          transaction_id?: unknown
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "time_draft_apply_contexts_workspace_id_agent_member_id_fkey"
            columns: ["workspace_id", "agent_member_id"]
            isOneToOne: false
            referencedRelation: "time_members"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "time_draft_apply_contexts_workspace_id_confirmer_member_id_fkey"
            columns: ["workspace_id", "confirmer_member_id"]
            isOneToOne: false
            referencedRelation: "time_members"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "time_draft_apply_contexts_workspace_id_draft_id_fkey"
            columns: ["workspace_id", "draft_id"]
            isOneToOne: false
            referencedRelation: "time_drafts"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      time_draft_client_requests: {
        Row: {
          agent_member_id: string
          client_token: string
          consented_team_id: string | null
          draft_id: string
          workspace_id: string
        }
        Insert: {
          agent_member_id: string
          client_token: string
          consented_team_id?: string | null
          draft_id: string
          workspace_id: string
        }
        Update: {
          agent_member_id?: string
          client_token?: string
          consented_team_id?: string | null
          draft_id?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "time_draft_client_requests_workspace_id_agent_member_id_fkey"
            columns: ["workspace_id", "agent_member_id"]
            isOneToOne: false
            referencedRelation: "time_members"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "time_draft_client_requests_workspace_id_consented_team_id_fkey"
            columns: ["workspace_id", "consented_team_id"]
            isOneToOne: false
            referencedRelation: "time_teams"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "time_draft_client_requests_workspace_id_draft_id_fkey"
            columns: ["workspace_id", "draft_id"]
            isOneToOne: false
            referencedRelation: "time_drafts"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      time_draft_op_types: {
        Row: {
          attention: string
          domain: string
          enabled: boolean
          needs_expected_revision: boolean
          op_type: string
          personal: boolean
        }
        Insert: {
          attention: string
          domain: string
          enabled?: boolean
          needs_expected_revision: boolean
          op_type: string
          personal: boolean
        }
        Update: {
          attention?: string
          domain?: string
          enabled?: boolean
          needs_expected_revision?: boolean
          op_type?: string
          personal?: boolean
        }
        Relationships: []
      }
      time_draft_ops: {
        Row: {
          activity_id: string | null
          applied_at: string | null
          args: Json
          base_snapshot: Json
          depends_on: string[]
          draft_id: string
          error_code: string | null
          expected_revision: number | null
          id: string
          op_key: string
          op_type: string
          result: Json | null
          seq: number
          status: string
          target_id: string | null
          target_ref: string | null
          team_id: string | null
          workspace_id: string
        }
        Insert: {
          activity_id?: string | null
          applied_at?: string | null
          args: Json
          base_snapshot: Json
          depends_on?: string[]
          draft_id: string
          error_code?: string | null
          expected_revision?: number | null
          id?: string
          op_key: string
          op_type: string
          result?: Json | null
          seq: number
          status?: string
          target_id?: string | null
          target_ref?: string | null
          team_id?: string | null
          workspace_id: string
        }
        Update: {
          activity_id?: string | null
          applied_at?: string | null
          args?: Json
          base_snapshot?: Json
          depends_on?: string[]
          draft_id?: string
          error_code?: string | null
          expected_revision?: number | null
          id?: string
          op_key?: string
          op_type?: string
          result?: Json | null
          seq?: number
          status?: string
          target_id?: string | null
          target_ref?: string | null
          team_id?: string | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "time_draft_ops_op_type_fkey"
            columns: ["op_type"]
            isOneToOne: false
            referencedRelation: "time_draft_op_types"
            referencedColumns: ["op_type"]
          },
          {
            foreignKeyName: "time_draft_ops_workspace_id_activity_id_fkey"
            columns: ["workspace_id", "activity_id"]
            isOneToOne: false
            referencedRelation: "time_activity"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "time_draft_ops_workspace_id_draft_id_fkey"
            columns: ["workspace_id", "draft_id"]
            isOneToOne: false
            referencedRelation: "time_drafts"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "time_draft_ops_workspace_id_team_id_fkey"
            columns: ["workspace_id", "team_id"]
            isOneToOne: false
            referencedRelation: "time_teams"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      time_drafts: {
        Row: {
          agent_member_id: string
          apply_group_id: string | null
          attention: string
          client_token: string | null
          confirm_preview_hash: string | null
          confirm_request_id: string | null
          created_at: string
          decided_at: string | null
          decided_by_member_id: string | null
          decision_note: string | null
          expires_at: string
          grant_id: string | null
          id: string
          ops_applied: number
          ops_skipped: number
          ops_total: number
          payload_hash: string
          rationale: string | null
          revision: number
          sponsor_member_id: string
          status: string
          status_reason: string | null
          supersedes_draft_id: string | null
          title: string
          workspace_id: string
        }
        Insert: {
          agent_member_id: string
          apply_group_id?: string | null
          attention?: string
          client_token?: string | null
          confirm_preview_hash?: string | null
          confirm_request_id?: string | null
          created_at?: string
          decided_at?: string | null
          decided_by_member_id?: string | null
          decision_note?: string | null
          expires_at?: string
          grant_id?: string | null
          id?: string
          ops_applied?: number
          ops_skipped?: number
          ops_total: number
          payload_hash: string
          rationale?: string | null
          revision?: number
          sponsor_member_id: string
          status?: string
          status_reason?: string | null
          supersedes_draft_id?: string | null
          title: string
          workspace_id: string
        }
        Update: {
          agent_member_id?: string
          apply_group_id?: string | null
          attention?: string
          client_token?: string | null
          confirm_preview_hash?: string | null
          confirm_request_id?: string | null
          created_at?: string
          decided_at?: string | null
          decided_by_member_id?: string | null
          decision_note?: string | null
          expires_at?: string
          grant_id?: string | null
          id?: string
          ops_applied?: number
          ops_skipped?: number
          ops_total?: number
          payload_hash?: string
          rationale?: string | null
          revision?: number
          sponsor_member_id?: string
          status?: string
          status_reason?: string | null
          supersedes_draft_id?: string | null
          title?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "time_drafts_grant_id_fkey"
            columns: ["grant_id"]
            isOneToOne: false
            referencedRelation: "time_agent_grants"
            referencedColumns: ["grant_id"]
          },
          {
            foreignKeyName: "time_drafts_workspace_id_agent_member_id_fkey"
            columns: ["workspace_id", "agent_member_id"]
            isOneToOne: false
            referencedRelation: "time_members"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "time_drafts_workspace_id_decided_by_member_id_fkey"
            columns: ["workspace_id", "decided_by_member_id"]
            isOneToOne: false
            referencedRelation: "time_members"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "time_drafts_workspace_id_sponsor_member_id_fkey"
            columns: ["workspace_id", "sponsor_member_id"]
            isOneToOne: false
            referencedRelation: "time_members"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "time_drafts_workspace_id_supersedes_draft_id_fkey"
            columns: ["workspace_id", "supersedes_draft_id"]
            isOneToOne: false
            referencedRelation: "time_drafts"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      time_event_types: {
        Row: {
          aliases: string[]
          category: string
          code: string
          entity_type: string
          i18n_key: string
          notify_types: string[]
          owner_section: string
          quiet_in_grace: boolean
          template_en: string
          template_ru: string
          undo_handler: string | null
          undoable: boolean
          visibility_class: string
        }
        Insert: {
          aliases?: string[]
          category: string
          code: string
          entity_type: string
          i18n_key: string
          notify_types?: string[]
          owner_section: string
          quiet_in_grace?: boolean
          template_en: string
          template_ru: string
          undo_handler?: string | null
          undoable?: boolean
          visibility_class?: string
        }
        Update: {
          aliases?: string[]
          category?: string
          code?: string
          entity_type?: string
          i18n_key?: string
          notify_types?: string[]
          owner_section?: string
          quiet_in_grace?: boolean
          template_en?: string
          template_ru?: string
          undo_handler?: string | null
          undoable?: boolean
          visibility_class?: string
        }
        Relationships: []
      }
      time_focus_events: {
        Row: {
          at: string
          device_id: string | null
          id: string
          kind: string
          member_id: string
          parallel_group_id: string
          session_id: string | null
          task_id: string | null
          workspace_id: string
        }
        Insert: {
          at: string
          device_id?: string | null
          id?: string
          kind: string
          member_id: string
          parallel_group_id: string
          session_id?: string | null
          task_id?: string | null
          workspace_id: string
        }
        Update: {
          at?: string
          device_id?: string | null
          id?: string
          kind?: string
          member_id?: string
          parallel_group_id?: string
          session_id?: string | null
          task_id?: string | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "time_focus_events_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: false
            referencedRelation: "time_work_sessions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "time_focus_events_workspace_id_member_id_fkey"
            columns: ["workspace_id", "member_id"]
            isOneToOne: false
            referencedRelation: "time_members"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "time_focus_events_workspace_id_task_id_fkey"
            columns: ["workspace_id", "task_id"]
            isOneToOne: false
            referencedRelation: "time_tasks"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      time_goal_directions: {
        Row: {
          bound_at: string
          direction_id: string
          goal_id: string
          mode: string
        }
        Insert: {
          bound_at?: string
          direction_id: string
          goal_id: string
          mode: string
        }
        Update: {
          bound_at?: string
          direction_id?: string
          goal_id?: string
          mode?: string
        }
        Relationships: [
          {
            foreignKeyName: "time_goal_directions_direction_id_fkey"
            columns: ["direction_id"]
            isOneToOne: false
            referencedRelation: "time_directions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "time_goal_directions_goal_id_fkey"
            columns: ["goal_id"]
            isOneToOne: false
            referencedRelation: "time_weekly_goals"
            referencedColumns: ["id"]
          },
        ]
      }
      time_goal_tasks: {
        Row: {
          bound_at: string
          goal_id: string
          mode: string
          task_id: string
        }
        Insert: {
          bound_at?: string
          goal_id: string
          mode: string
          task_id: string
        }
        Update: {
          bound_at?: string
          goal_id?: string
          mode?: string
          task_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "time_goal_tasks_goal_id_fkey"
            columns: ["goal_id"]
            isOneToOne: false
            referencedRelation: "time_weekly_goals"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "time_goal_tasks_task_id_fkey"
            columns: ["task_id"]
            isOneToOne: false
            referencedRelation: "time_tasks"
            referencedColumns: ["id"]
          },
        ]
      }
      time_goal_work_snapshots: {
        Row: {
          goal_id: string
          member_id: string
          task_id: string
          team_id: string | null
          work: unknown
        }
        Insert: {
          goal_id: string
          member_id: string
          task_id: string
          team_id?: string | null
          work: unknown
        }
        Update: {
          goal_id?: string
          member_id?: string
          task_id?: string
          team_id?: string | null
          work?: unknown
        }
        Relationships: [
          {
            foreignKeyName: "time_goal_work_snapshots_goal_id_fkey"
            columns: ["goal_id"]
            isOneToOne: false
            referencedRelation: "time_weekly_goals"
            referencedColumns: ["id"]
          },
        ]
      }
      time_labels: {
        Row: {
          archived_at: string | null
          color: string
          created_at: string
          created_by: string | null
          id: string
          is_group: boolean
          name: string
          parent_label_id: string | null
          revision: number
          team_id: string | null
          updated_at: string
          updated_by: string | null
          workspace_id: string
        }
        Insert: {
          archived_at?: string | null
          color: string
          created_at?: string
          created_by?: string | null
          id?: string
          is_group?: boolean
          name: string
          parent_label_id?: string | null
          revision?: number
          team_id?: string | null
          updated_at?: string
          updated_by?: string | null
          workspace_id: string
        }
        Update: {
          archived_at?: string | null
          color?: string
          created_at?: string
          created_by?: string | null
          id?: string
          is_group?: boolean
          name?: string
          parent_label_id?: string | null
          revision?: number
          team_id?: string | null
          updated_at?: string
          updated_by?: string | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "time_labels_workspace_id_created_by_fkey"
            columns: ["workspace_id", "created_by"]
            isOneToOne: false
            referencedRelation: "time_members"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "time_labels_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "time_workspaces"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "time_labels_workspace_id_parent_label_id_fkey"
            columns: ["workspace_id", "parent_label_id"]
            isOneToOne: false
            referencedRelation: "time_labels"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "time_labels_workspace_id_team_id_fkey"
            columns: ["workspace_id", "team_id"]
            isOneToOne: false
            referencedRelation: "time_teams"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "time_labels_workspace_id_updated_by_fkey"
            columns: ["workspace_id", "updated_by"]
            isOneToOne: false
            referencedRelation: "time_members"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      time_live_updates: {
        Row: {
          changed_at: string
          feature: string
          id: string
          scope_id: string
          workspace_id: string
        }
        Insert: {
          changed_at: string
          feature: string
          id?: string
          scope_id: string
          workspace_id: string
        }
        Update: {
          changed_at?: string
          feature?: string
          id?: string
          scope_id?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "time_live_updates_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "time_workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      time_member_settings: {
        Row: {
          closed_on_top: boolean
          created_at: string
          created_by: string | null
          default_team_id: string | null
          member_id: string
          prefs: Json
          revision: number
          show_time_tracking: boolean
          time_zone: string | null
          updated_at: string
          updated_by: string | null
          workspace_id: string
        }
        Insert: {
          closed_on_top?: boolean
          created_at?: string
          created_by?: string | null
          default_team_id?: string | null
          member_id: string
          prefs?: Json
          revision?: number
          show_time_tracking?: boolean
          time_zone?: string | null
          updated_at?: string
          updated_by?: string | null
          workspace_id: string
        }
        Update: {
          closed_on_top?: boolean
          created_at?: string
          created_by?: string | null
          default_team_id?: string | null
          member_id?: string
          prefs?: Json
          revision?: number
          show_time_tracking?: boolean
          time_zone?: string | null
          updated_at?: string
          updated_by?: string | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "time_member_settings_workspace_id_created_by_fkey"
            columns: ["workspace_id", "created_by"]
            isOneToOne: false
            referencedRelation: "time_members"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "time_member_settings_workspace_id_default_team_id_fkey"
            columns: ["workspace_id", "default_team_id"]
            isOneToOne: false
            referencedRelation: "time_teams"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "time_member_settings_workspace_id_member_id_fkey"
            columns: ["workspace_id", "member_id"]
            isOneToOne: false
            referencedRelation: "time_members"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "time_member_settings_workspace_id_updated_by_fkey"
            columns: ["workspace_id", "updated_by"]
            isOneToOne: false
            referencedRelation: "time_members"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      time_members: {
        Row: {
          agent_client_id: string | null
          auth_user_id: string | null
          avatar_url: string | null
          created_at: string
          created_by: string | null
          deactivated_at: string | null
          deactivated_by: string | null
          deactivation_reason: string | null
          display_name: string
          email: string | null
          handle: string
          id: string
          kind: string
          origin: string
          person_id: string | null
          revision: number
          role: string
          sponsor_member_id: string | null
          status: string
          updated_at: string
          updated_by: string | null
          workspace_id: string
        }
        Insert: {
          agent_client_id?: string | null
          auth_user_id?: string | null
          avatar_url?: string | null
          created_at?: string
          created_by?: string | null
          deactivated_at?: string | null
          deactivated_by?: string | null
          deactivation_reason?: string | null
          display_name: string
          email?: string | null
          handle: string
          id?: string
          kind?: string
          origin?: string
          person_id?: string | null
          revision?: number
          role?: string
          sponsor_member_id?: string | null
          status?: string
          updated_at?: string
          updated_by?: string | null
          workspace_id: string
        }
        Update: {
          agent_client_id?: string | null
          auth_user_id?: string | null
          avatar_url?: string | null
          created_at?: string
          created_by?: string | null
          deactivated_at?: string | null
          deactivated_by?: string | null
          deactivation_reason?: string | null
          display_name?: string
          email?: string | null
          handle?: string
          id?: string
          kind?: string
          origin?: string
          person_id?: string | null
          revision?: number
          role?: string
          sponsor_member_id?: string | null
          status?: string
          updated_at?: string
          updated_by?: string | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "time_members_person_id_fkey"
            columns: ["person_id"]
            isOneToOne: false
            referencedRelation: "persons"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "time_members_workspace_id_created_by_fkey"
            columns: ["workspace_id", "created_by"]
            isOneToOne: false
            referencedRelation: "time_members"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "time_members_workspace_id_deactivated_by_fkey"
            columns: ["workspace_id", "deactivated_by"]
            isOneToOne: false
            referencedRelation: "time_members"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "time_members_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "time_workspaces"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "time_members_workspace_id_sponsor_member_id_fkey"
            columns: ["workspace_id", "sponsor_member_id"]
            isOneToOne: false
            referencedRelation: "time_members"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "time_members_workspace_id_updated_by_fkey"
            columns: ["workspace_id", "updated_by"]
            isOneToOne: false
            referencedRelation: "time_members"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      time_notification_deliveries: {
        Row: {
          attempt_count: number
          attempt_log: Json
          digest_id: string | null
          finished_at: string | null
          id: string
          lease_until: string | null
          next_attempt_at: string
          notification_id: string
          scheduled_at: string
          suppressed_reason: string | null
        }
        Insert: {
          attempt_count?: number
          attempt_log?: Json
          digest_id?: string | null
          finished_at?: string | null
          id?: string
          lease_until?: string | null
          next_attempt_at: string
          notification_id: string
          scheduled_at: string
          suppressed_reason?: string | null
        }
        Update: {
          attempt_count?: number
          attempt_log?: Json
          digest_id?: string | null
          finished_at?: string | null
          id?: string
          lease_until?: string | null
          next_attempt_at?: string
          notification_id?: string
          scheduled_at?: string
          suppressed_reason?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "time_notification_deliveries_digest_id_fkey"
            columns: ["digest_id"]
            isOneToOne: true
            referencedRelation: "notification_digests"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "time_notification_deliveries_notification_id_fkey"
            columns: ["notification_id"]
            isOneToOne: false
            referencedRelation: "time_notifications"
            referencedColumns: ["id"]
          },
        ]
      }
      time_notification_prefs: {
        Row: {
          category: string
          email: string
          member_id: string
          web_push: boolean
          workspace_id: string
        }
        Insert: {
          category: string
          email?: string
          member_id: string
          web_push: boolean
          workspace_id: string
        }
        Update: {
          category?: string
          email?: string
          member_id?: string
          web_push?: boolean
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "time_notification_prefs_workspace_id_member_id_fkey"
            columns: ["workspace_id", "member_id"]
            isOneToOne: false
            referencedRelation: "time_members"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      time_notification_types: {
        Row: {
          category: string
          class: string
          entity_type: string
          priority: string
          type: string
          web_push_default: boolean
        }
        Insert: {
          category: string
          class: string
          entity_type: string
          priority: string
          type: string
          web_push_default: boolean
        }
        Update: {
          category?: string
          class?: string
          entity_type?: string
          priority?: string
          type?: string
          web_push_default?: boolean
        }
        Relationships: []
      }
      time_notifications: {
        Row: {
          category: string
          class: string
          count: number
          created_at: string
          dedupe_key: string
          deleted_at: string | null
          entity_id: string
          entity_type: string
          expires_at: string | null
          id: string
          payload: Json
          priority: string
          read_at: string | null
          recipient_member_id: string
          resolved_at: string | null
          snoozed_until: string | null
          type: string
          updated_at: string
          workspace_id: string
        }
        Insert: {
          category: string
          class: string
          count?: number
          created_at?: string
          dedupe_key: string
          deleted_at?: string | null
          entity_id: string
          entity_type: string
          expires_at?: string | null
          id?: string
          payload: Json
          priority: string
          read_at?: string | null
          recipient_member_id: string
          resolved_at?: string | null
          snoozed_until?: string | null
          type: string
          updated_at?: string
          workspace_id: string
        }
        Update: {
          category?: string
          class?: string
          count?: number
          created_at?: string
          dedupe_key?: string
          deleted_at?: string | null
          entity_id?: string
          entity_type?: string
          expires_at?: string | null
          id?: string
          payload?: Json
          priority?: string
          read_at?: string | null
          recipient_member_id?: string
          resolved_at?: string | null
          snoozed_until?: string | null
          type?: string
          updated_at?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "time_notifications_type_category_entity_type_class_priorit_fkey"
            columns: ["type", "category", "entity_type", "class", "priority"]
            isOneToOne: false
            referencedRelation: "time_notification_types"
            referencedColumns: [
              "type",
              "category",
              "entity_type",
              "class",
              "priority",
            ]
          },
          {
            foreignKeyName: "time_notifications_workspace_id_recipient_member_id_fkey"
            columns: ["workspace_id", "recipient_member_id"]
            isOneToOne: false
            referencedRelation: "time_members"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      time_plan_create_requests: {
        Row: {
          actor_member_id: string
          payload_digest: string
          plan_id: string
          request_id: string
          workspace_id: string
        }
        Insert: {
          actor_member_id: string
          payload_digest: string
          plan_id: string
          request_id: string
          workspace_id: string
        }
        Update: {
          actor_member_id?: string
          payload_digest?: string
          plan_id?: string
          request_id?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "time_plan_create_requests_workspace_id_actor_member_id_fkey"
            columns: ["workspace_id", "actor_member_id"]
            isOneToOne: false
            referencedRelation: "time_members"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      time_planner_preferences: {
        Row: {
          created_at: string
          created_by: string
          default_slot_minutes: number
          goal_minutes: number
          goals_grouping: string
          member_id: string
          morning_digest_enabled: boolean
          morning_digest_time: string
          planner_agenda: string
          planner_sort: string
          reminder_offsets_minutes: number[]
          reminders_enabled: boolean
          reminders_updated_at: string
          revision: number
          today_goals_collapsed: boolean
          updated_at: string
          updated_by: string
          work_weekdays: number[]
          workspace_id: string
        }
        Insert: {
          created_at?: string
          created_by: string
          default_slot_minutes?: number
          goal_minutes?: number
          goals_grouping?: string
          member_id: string
          morning_digest_enabled?: boolean
          morning_digest_time?: string
          planner_agenda?: string
          planner_sort?: string
          reminder_offsets_minutes?: number[]
          reminders_enabled?: boolean
          reminders_updated_at?: string
          revision?: number
          today_goals_collapsed?: boolean
          updated_at?: string
          updated_by: string
          work_weekdays?: number[]
          workspace_id: string
        }
        Update: {
          created_at?: string
          created_by?: string
          default_slot_minutes?: number
          goal_minutes?: number
          goals_grouping?: string
          member_id?: string
          morning_digest_enabled?: boolean
          morning_digest_time?: string
          planner_agenda?: string
          planner_sort?: string
          reminder_offsets_minutes?: number[]
          reminders_enabled?: boolean
          reminders_updated_at?: string
          revision?: number
          today_goals_collapsed?: boolean
          updated_at?: string
          updated_by?: string
          work_weekdays?: number[]
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "time_planner_preferences_workspace_id_created_by_fkey"
            columns: ["workspace_id", "created_by"]
            isOneToOne: false
            referencedRelation: "time_members"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "time_planner_preferences_workspace_id_member_id_fkey"
            columns: ["workspace_id", "member_id"]
            isOneToOne: false
            referencedRelation: "time_members"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "time_planner_preferences_workspace_id_updated_by_fkey"
            columns: ["workspace_id", "updated_by"]
            isOneToOne: false
            referencedRelation: "time_members"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      time_plans: {
        Row: {
          canceled_at: string | null
          closed_by_event_id: string | null
          completed_at: string | null
          created_at: string
          created_by: string | null
          deleted_at: string | null
          duration_minutes: number | null
          estimate_minutes: number | null
          hidden_by_series: boolean
          id: string
          is_exception: boolean
          is_read_only: boolean
          kind: string
          location: string | null
          member_id: string
          notes: string | null
          occurrence_date: string | null
          plan_date: string
          priority_override: number | null
          reminder_schedule_changed_at: string
          revision: number
          series_id: string | null
          sort_order: number
          source: string
          span_days: number
          starts_at: string | null
          task_id: string | null
          team_id: string
          time_mode: string
          time_zone: string
          title: string | null
          updated_at: string
          updated_by: string | null
          visibility: string
          workspace_id: string
        }
        Insert: {
          canceled_at?: string | null
          closed_by_event_id?: string | null
          completed_at?: string | null
          created_at?: string
          created_by?: string | null
          deleted_at?: string | null
          duration_minutes?: number | null
          estimate_minutes?: number | null
          hidden_by_series?: boolean
          id?: string
          is_exception?: boolean
          is_read_only?: boolean
          kind: string
          location?: string | null
          member_id: string
          notes?: string | null
          occurrence_date?: string | null
          plan_date: string
          priority_override?: number | null
          reminder_schedule_changed_at?: string
          revision?: number
          series_id?: string | null
          sort_order: number
          source?: string
          span_days?: number
          starts_at?: string | null
          task_id?: string | null
          team_id: string
          time_mode: string
          time_zone: string
          title?: string | null
          updated_at?: string
          updated_by?: string | null
          visibility?: string
          workspace_id: string
        }
        Update: {
          canceled_at?: string | null
          closed_by_event_id?: string | null
          completed_at?: string | null
          created_at?: string
          created_by?: string | null
          deleted_at?: string | null
          duration_minutes?: number | null
          estimate_minutes?: number | null
          hidden_by_series?: boolean
          id?: string
          is_exception?: boolean
          is_read_only?: boolean
          kind?: string
          location?: string | null
          member_id?: string
          notes?: string | null
          occurrence_date?: string | null
          plan_date?: string
          priority_override?: number | null
          reminder_schedule_changed_at?: string
          revision?: number
          series_id?: string | null
          sort_order?: number
          source?: string
          span_days?: number
          starts_at?: string | null
          task_id?: string | null
          team_id?: string
          time_mode?: string
          time_zone?: string
          title?: string | null
          updated_at?: string
          updated_by?: string | null
          visibility?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "time_plans_series_fk"
            columns: ["workspace_id", "series_id"]
            isOneToOne: false
            referencedRelation: "time_recurrence_series"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "time_plans_workspace_id_closed_by_event_id_fkey"
            columns: ["workspace_id", "closed_by_event_id"]
            isOneToOne: false
            referencedRelation: "time_activity"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "time_plans_workspace_id_created_by_fkey"
            columns: ["workspace_id", "created_by"]
            isOneToOne: false
            referencedRelation: "time_members"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "time_plans_workspace_id_member_id_fkey"
            columns: ["workspace_id", "member_id"]
            isOneToOne: false
            referencedRelation: "time_members"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "time_plans_workspace_id_task_id_fkey"
            columns: ["workspace_id", "task_id"]
            isOneToOne: false
            referencedRelation: "time_tasks"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "time_plans_workspace_id_team_id_fkey"
            columns: ["workspace_id", "team_id"]
            isOneToOne: false
            referencedRelation: "time_teams"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "time_plans_workspace_id_updated_by_fkey"
            columns: ["workspace_id", "updated_by"]
            isOneToOne: false
            referencedRelation: "time_members"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      time_project_teams: {
        Row: {
          added_via: string
          created_at: string
          created_by: string | null
          project_id: string
          team_id: string
          workspace_id: string
        }
        Insert: {
          added_via?: string
          created_at?: string
          created_by?: string | null
          project_id: string
          team_id: string
          workspace_id: string
        }
        Update: {
          added_via?: string
          created_at?: string
          created_by?: string | null
          project_id?: string
          team_id?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "time_project_teams_workspace_id_created_by_fkey"
            columns: ["workspace_id", "created_by"]
            isOneToOne: false
            referencedRelation: "time_members"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "time_project_teams_workspace_id_project_id_fkey"
            columns: ["workspace_id", "project_id"]
            isOneToOne: false
            referencedRelation: "time_projects"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "time_project_teams_workspace_id_team_id_fkey"
            columns: ["workspace_id", "team_id"]
            isOneToOne: false
            referencedRelation: "time_teams"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      time_projects: {
        Row: {
          canceled_at: string | null
          closed_at: string | null
          color_index: number
          completed_at: string | null
          created_at: string
          created_by: string | null
          deleted_at: string | null
          description: string | null
          icon: string | null
          id: string
          kind: string
          lead_member_id: string | null
          lead_team_id: string
          name: string
          number: number
          priority: number
          progress_basis: string
          revision: number
          sort_order: number
          start_date: string | null
          start_precision: string | null
          started_at: string | null
          status: string
          summary: string | null
          target_date: string | null
          target_precision: string | null
          update_schedule: string
          update_schedule_rule: Json | null
          updated_at: string
          updated_by: string | null
          workspace_id: string
        }
        Insert: {
          canceled_at?: string | null
          closed_at?: string | null
          color_index?: number
          completed_at?: string | null
          created_at?: string
          created_by?: string | null
          deleted_at?: string | null
          description?: string | null
          icon?: string | null
          id?: string
          kind?: string
          lead_member_id?: string | null
          lead_team_id: string
          name: string
          number: number
          priority?: number
          progress_basis: string
          revision?: number
          sort_order?: number
          start_date?: string | null
          start_precision?: string | null
          started_at?: string | null
          status?: string
          summary?: string | null
          target_date?: string | null
          target_precision?: string | null
          update_schedule?: string
          update_schedule_rule?: Json | null
          updated_at?: string
          updated_by?: string | null
          workspace_id: string
        }
        Update: {
          canceled_at?: string | null
          closed_at?: string | null
          color_index?: number
          completed_at?: string | null
          created_at?: string
          created_by?: string | null
          deleted_at?: string | null
          description?: string | null
          icon?: string | null
          id?: string
          kind?: string
          lead_member_id?: string | null
          lead_team_id?: string
          name?: string
          number?: number
          priority?: number
          progress_basis?: string
          revision?: number
          sort_order?: number
          start_date?: string | null
          start_precision?: string | null
          started_at?: string | null
          status?: string
          summary?: string | null
          target_date?: string | null
          target_precision?: string | null
          update_schedule?: string
          update_schedule_rule?: Json | null
          updated_at?: string
          updated_by?: string | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "time_catalog_projects_lead_team_fk"
            columns: ["workspace_id", "lead_team_id"]
            isOneToOne: false
            referencedRelation: "time_teams"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "time_catalog_projects_workspace_fk"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "time_workspaces"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "time_project_lead_member"
            columns: ["workspace_id", "lead_member_id"]
            isOneToOne: false
            referencedRelation: "time_members"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "time_project_leading_link"
            columns: ["workspace_id", "id", "lead_team_id"]
            isOneToOne: false
            referencedRelation: "time_project_teams"
            referencedColumns: ["workspace_id", "project_id", "team_id"]
          },
          {
            foreignKeyName: "time_projects_created_by_catalog"
            columns: ["workspace_id", "created_by"]
            isOneToOne: false
            referencedRelation: "time_members"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "time_projects_updated_by_catalog"
            columns: ["workspace_id", "updated_by"]
            isOneToOne: false
            referencedRelation: "time_members"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      time_recurrence_exceptions: {
        Row: {
          kind: string
          occurrence_date: string
          permanent: boolean
          replacement: Json | null
          series_id: string
          updated_at: string
          workspace_id: string
        }
        Insert: {
          kind: string
          occurrence_date: string
          permanent?: boolean
          replacement?: Json | null
          series_id: string
          updated_at?: string
          workspace_id: string
        }
        Update: {
          kind?: string
          occurrence_date?: string
          permanent?: boolean
          replacement?: Json | null
          series_id?: string
          updated_at?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "time_recurrence_exceptions_workspace_id_series_id_fkey"
            columns: ["workspace_id", "series_id"]
            isOneToOne: false
            referencedRelation: "time_recurrence_series"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      time_recurrence_requests: {
        Row: {
          member_id: string
          payload_digest: string
          request_id: string
          series_id: string
          workspace_id: string
        }
        Insert: {
          member_id: string
          payload_digest: string
          request_id: string
          series_id: string
          workspace_id: string
        }
        Update: {
          member_id?: string
          payload_digest?: string
          request_id?: string
          series_id?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "time_recurrence_requests_workspace_id_member_id_fkey"
            columns: ["workspace_id", "member_id"]
            isOneToOne: false
            referencedRelation: "time_members"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "time_recurrence_requests_workspace_id_series_id_fkey"
            columns: ["workspace_id", "series_id"]
            isOneToOne: false
            referencedRelation: "time_recurrence_series"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      time_recurrence_series: {
        Row: {
          anchor_date: string
          created_at: string
          created_by: string
          deleted_at: string | null
          direction_id: string | null
          duration_minutes: number | null
          enabled: boolean
          end_count: number | null
          end_date: string | null
          end_kind: string
          estimate_minutes: number | null
          frequency: string
          id: string
          interval: number
          kind: string
          location: string | null
          materialized_through: string | null
          member_id: string
          month_ordinal: number | null
          monthly_pattern: string | null
          notes: string | null
          preset: string
          priority_override: number | null
          project_id: string | null
          revision: number
          split_from_series_id: string | null
          start_time: string | null
          task_defaults: Json
          task_priority: number
          team_id: string
          time_mode: string
          time_zone: string
          title: string
          updated_at: string
          updated_by: string
          weekdays: number[]
          workspace_id: string
        }
        Insert: {
          anchor_date: string
          created_at?: string
          created_by: string
          deleted_at?: string | null
          direction_id?: string | null
          duration_minutes?: number | null
          enabled?: boolean
          end_count?: number | null
          end_date?: string | null
          end_kind: string
          estimate_minutes?: number | null
          frequency: string
          id?: string
          interval: number
          kind: string
          location?: string | null
          materialized_through?: string | null
          member_id: string
          month_ordinal?: number | null
          monthly_pattern?: string | null
          notes?: string | null
          preset: string
          priority_override?: number | null
          project_id?: string | null
          revision?: number
          split_from_series_id?: string | null
          start_time?: string | null
          task_defaults?: Json
          task_priority?: number
          team_id: string
          time_mode: string
          time_zone: string
          title: string
          updated_at?: string
          updated_by: string
          weekdays: number[]
          workspace_id: string
        }
        Update: {
          anchor_date?: string
          created_at?: string
          created_by?: string
          deleted_at?: string | null
          direction_id?: string | null
          duration_minutes?: number | null
          enabled?: boolean
          end_count?: number | null
          end_date?: string | null
          end_kind?: string
          estimate_minutes?: number | null
          frequency?: string
          id?: string
          interval?: number
          kind?: string
          location?: string | null
          materialized_through?: string | null
          member_id?: string
          month_ordinal?: number | null
          monthly_pattern?: string | null
          notes?: string | null
          preset?: string
          priority_override?: number | null
          project_id?: string | null
          revision?: number
          split_from_series_id?: string | null
          start_time?: string | null
          task_defaults?: Json
          task_priority?: number
          team_id?: string
          time_mode?: string
          time_zone?: string
          title?: string
          updated_at?: string
          updated_by?: string
          weekdays?: number[]
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "time_recurrence_series_workspace_id_created_by_fkey"
            columns: ["workspace_id", "created_by"]
            isOneToOne: false
            referencedRelation: "time_members"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "time_recurrence_series_workspace_id_member_id_fkey"
            columns: ["workspace_id", "member_id"]
            isOneToOne: false
            referencedRelation: "time_members"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "time_recurrence_series_workspace_id_project_id_direction_i_fkey"
            columns: ["workspace_id", "project_id", "direction_id"]
            isOneToOne: false
            referencedRelation: "time_directions"
            referencedColumns: ["workspace_id", "project_id", "id"]
          },
          {
            foreignKeyName: "time_recurrence_series_workspace_id_project_id_fkey"
            columns: ["workspace_id", "project_id"]
            isOneToOne: false
            referencedRelation: "time_projects"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "time_recurrence_series_workspace_id_split_from_series_id_fkey"
            columns: ["workspace_id", "split_from_series_id"]
            isOneToOne: false
            referencedRelation: "time_recurrence_series"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "time_recurrence_series_workspace_id_team_id_fkey"
            columns: ["workspace_id", "team_id"]
            isOneToOne: false
            referencedRelation: "time_teams"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "time_recurrence_series_workspace_id_updated_by_fkey"
            columns: ["workspace_id", "updated_by"]
            isOneToOne: false
            referencedRelation: "time_members"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      time_strategy_counters: {
        Row: {
          next_initiative_number: number
          next_project_number: number
          workspace_id: string
        }
        Insert: {
          next_initiative_number?: number
          next_project_number?: number
          workspace_id: string
        }
        Update: {
          next_initiative_number?: number
          next_project_number?: number
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "time_strategy_counters_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: true
            referencedRelation: "time_workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      time_strategy_settings: {
        Row: {
          created_at: string
          created_by: string | null
          default_progress_basis: string
          initiative_max_depth: number
          initiative_reminders: Json
          initiatives_enabled: boolean
          project_reminders: Json
          revision: number
          updated_at: string
          updated_by: string | null
          workspace_id: string
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          default_progress_basis?: string
          initiative_max_depth?: number
          initiative_reminders?: Json
          initiatives_enabled?: boolean
          project_reminders?: Json
          revision?: number
          updated_at?: string
          updated_by?: string | null
          workspace_id: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          default_progress_basis?: string
          initiative_max_depth?: number
          initiative_reminders?: Json
          initiatives_enabled?: boolean
          project_reminders?: Json
          revision?: number
          updated_at?: string
          updated_by?: string | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "time_strategy_settings_workspace_id_created_by_fkey"
            columns: ["workspace_id", "created_by"]
            isOneToOne: false
            referencedRelation: "time_members"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "time_strategy_settings_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: true
            referencedRelation: "time_workspaces"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "time_strategy_settings_workspace_id_updated_by_fkey"
            columns: ["workspace_id", "updated_by"]
            isOneToOne: false
            referencedRelation: "time_members"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      time_task_activity_contexts: {
        Row: {
          group_id: string
          group_kind: string
          task_id: string
          undo_of_id: string | null
        }
        Insert: {
          group_id: string
          group_kind: string
          task_id: string
          undo_of_id?: string | null
        }
        Update: {
          group_id?: string
          group_kind?: string
          task_id?: string
          undo_of_id?: string | null
        }
        Relationships: []
      }
      time_task_batch_entries: {
        Row: {
          batch_id: string
          before_fields: Json
          before_labels: string[]
          before_revision: number
          expected_revision: number | null
          task_id: string
        }
        Insert: {
          batch_id: string
          before_fields: Json
          before_labels: string[]
          before_revision: number
          expected_revision?: number | null
          task_id: string
        }
        Update: {
          batch_id?: string
          before_fields?: Json
          before_labels?: string[]
          before_revision?: number
          expected_revision?: number | null
          task_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "time_task_batch_entries_batch_id_fkey"
            columns: ["batch_id"]
            isOneToOne: false
            referencedRelation: "time_task_batches"
            referencedColumns: ["id"]
          },
        ]
      }
      time_task_batch_families: {
        Row: {
          batch_id: string
          expected_members: string[] | null
          root_task_id: string
        }
        Insert: {
          batch_id: string
          expected_members?: string[] | null
          root_task_id: string
        }
        Update: {
          batch_id?: string
          expected_members?: string[] | null
          root_task_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "time_task_batch_families_batch_id_fkey"
            columns: ["batch_id"]
            isOneToOne: false
            referencedRelation: "time_task_batches"
            referencedColumns: ["id"]
          },
        ]
      }
      time_task_batch_labels: {
        Row: {
          batch_id: string
          expected_revision: number
          label_id: string
        }
        Insert: {
          batch_id: string
          expected_revision: number
          label_id: string
        }
        Update: {
          batch_id?: string
          expected_revision?: number
          label_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "time_task_batch_labels_batch_id_fkey"
            columns: ["batch_id"]
            isOneToOne: false
            referencedRelation: "time_task_batches"
            referencedColumns: ["id"]
          },
        ]
      }
      time_task_batch_project_links: {
        Row: {
          batch_id: string
          event_id: string
          expected_revision: number | null
          project_id: string
          team_id: string
        }
        Insert: {
          batch_id: string
          event_id: string
          expected_revision?: number | null
          project_id: string
          team_id: string
        }
        Update: {
          batch_id?: string
          event_id?: string
          expected_revision?: number | null
          project_id?: string
          team_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "time_task_batch_project_links_batch_id_fkey"
            columns: ["batch_id"]
            isOneToOne: false
            referencedRelation: "time_task_batches"
            referencedColumns: ["id"]
          },
        ]
      }
      time_task_batches: {
        Row: {
          actor_member_id: string
          created_at: string
          id: string
          phase: string
          reorder_scope: Json | null
          sibling_ids: string[] | null
          undo_group_id: string | null
          workspace_id: string
        }
        Insert: {
          actor_member_id: string
          created_at?: string
          id?: string
          phase?: string
          reorder_scope?: Json | null
          sibling_ids?: string[] | null
          undo_group_id?: string | null
          workspace_id: string
        }
        Update: {
          actor_member_id?: string
          created_at?: string
          id?: string
          phase?: string
          reorder_scope?: Json | null
          sibling_ids?: string[] | null
          undo_group_id?: string | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "time_task_batches_workspace_id_actor_member_id_fkey"
            columns: ["workspace_id", "actor_member_id"]
            isOneToOne: false
            referencedRelation: "time_members"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "time_task_batches_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "time_workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      time_task_completion_entries: {
        Row: {
          before_canceled_at: string | null
          before_completed_at: string | null
          before_started_at: string | null
          before_state_id: string
          completion_id: string
          event_id: string | null
          expected_revision: number
          in_root_family: boolean
          target_state_id: string | null
          task_id: string
        }
        Insert: {
          before_canceled_at?: string | null
          before_completed_at?: string | null
          before_started_at?: string | null
          before_state_id: string
          completion_id: string
          event_id?: string | null
          expected_revision: number
          in_root_family?: boolean
          target_state_id?: string | null
          task_id: string
        }
        Update: {
          before_canceled_at?: string | null
          before_completed_at?: string | null
          before_started_at?: string | null
          before_state_id?: string
          completion_id?: string
          event_id?: string | null
          expected_revision?: number
          in_root_family?: boolean
          target_state_id?: string | null
          task_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "time_task_completion_entries_completion_id_fkey"
            columns: ["completion_id"]
            isOneToOne: false
            referencedRelation: "time_task_completions"
            referencedColumns: ["id"]
          },
        ]
      }
      time_task_completions: {
        Row: {
          actor_member_id: string
          created_at: string
          id: string
          mode: string
          phase: string
          root_task_id: string
          team_id: string
          undo_group_id: string | null
          workspace_id: string
        }
        Insert: {
          actor_member_id: string
          created_at?: string
          id?: string
          mode: string
          phase?: string
          root_task_id: string
          team_id: string
          undo_group_id?: string | null
          workspace_id: string
        }
        Update: {
          actor_member_id?: string
          created_at?: string
          id?: string
          mode?: string
          phase?: string
          root_task_id?: string
          team_id?: string
          undo_group_id?: string | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "time_task_completions_workspace_id_actor_member_id_fkey"
            columns: ["workspace_id", "actor_member_id"]
            isOneToOne: false
            referencedRelation: "time_members"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "time_task_completions_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "time_workspaces"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "time_task_completions_workspace_id_team_id_fkey"
            columns: ["workspace_id", "team_id"]
            isOneToOne: false
            referencedRelation: "time_teams"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      time_task_create_requests: {
        Row: {
          creator_member_id: string
          payload_digest: string
          request_id: string
          task_id: string
          workspace_id: string
        }
        Insert: {
          creator_member_id: string
          payload_digest: string
          request_id: string
          task_id: string
          workspace_id: string
        }
        Update: {
          creator_member_id?: string
          payload_digest?: string
          request_id?: string
          task_id?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "time_task_create_requests_workspace_id_creator_member_id_fkey"
            columns: ["workspace_id", "creator_member_id"]
            isOneToOne: false
            referencedRelation: "time_members"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "time_task_create_requests_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "time_workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      time_task_duplicate_resets: {
        Row: {
          state_id: string
          task_id: string
          workspace_id: string
        }
        Insert: {
          state_id: string
          task_id: string
          workspace_id: string
        }
        Update: {
          state_id?: string
          task_id?: string
          workspace_id?: string
        }
        Relationships: []
      }
      time_task_identifiers: {
        Row: {
          created_at: string
          identifier: string
          is_current: boolean
          number: number
          task_id: string
          team_id: string
          workspace_id: string
        }
        Insert: {
          created_at?: string
          identifier: string
          is_current?: boolean
          number: number
          task_id: string
          team_id: string
          workspace_id: string
        }
        Update: {
          created_at?: string
          identifier?: string
          is_current?: boolean
          number?: number
          task_id?: string
          team_id?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "time_task_identifiers_workspace_id_task_id_fkey"
            columns: ["workspace_id", "task_id"]
            isOneToOne: false
            referencedRelation: "time_tasks"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "time_task_identifiers_workspace_id_team_id_fkey"
            columns: ["workspace_id", "team_id"]
            isOneToOne: false
            referencedRelation: "time_teams"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      time_task_label_detachments: {
        Row: {
          task_id: string
          workspace_id: string
        }
        Insert: {
          task_id: string
          workspace_id: string
        }
        Update: {
          task_id?: string
          workspace_id?: string
        }
        Relationships: []
      }
      time_task_labels: {
        Row: {
          created_at: string
          created_by: string | null
          label_id: string
          parent_label_id: string | null
          task_id: string
          workspace_id: string
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          label_id: string
          parent_label_id?: string | null
          task_id: string
          workspace_id: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          label_id?: string
          parent_label_id?: string | null
          task_id?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "time_task_labels_workspace_id_created_by_fkey"
            columns: ["workspace_id", "created_by"]
            isOneToOne: false
            referencedRelation: "time_members"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "time_task_labels_workspace_id_label_id_fkey"
            columns: ["workspace_id", "label_id"]
            isOneToOne: false
            referencedRelation: "time_labels"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "time_task_labels_workspace_id_task_id_fkey"
            columns: ["workspace_id", "task_id"]
            isOneToOne: false
            referencedRelation: "time_tasks"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      time_task_relation_locks: {
        Row: {
          workspace_id: string
        }
        Insert: {
          workspace_id: string
        }
        Update: {
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "time_task_relation_locks_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: true
            referencedRelation: "time_workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      time_task_relations: {
        Row: {
          created_at: string
          created_by: string | null
          id: string
          related_task_id: string
          task_id: string
          type: string
          updated_at: string
          updated_by: string | null
          workspace_id: string
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          id?: string
          related_task_id: string
          task_id: string
          type: string
          updated_at?: string
          updated_by?: string | null
          workspace_id: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          id?: string
          related_task_id?: string
          task_id?: string
          type?: string
          updated_at?: string
          updated_by?: string | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "time_task_relations_workspace_id_created_by_fkey"
            columns: ["workspace_id", "created_by"]
            isOneToOne: false
            referencedRelation: "time_members"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "time_task_relations_workspace_id_related_task_id_fkey"
            columns: ["workspace_id", "related_task_id"]
            isOneToOne: false
            referencedRelation: "time_tasks"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "time_task_relations_workspace_id_task_id_fkey"
            columns: ["workspace_id", "task_id"]
            isOneToOne: false
            referencedRelation: "time_tasks"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "time_task_relations_workspace_id_updated_by_fkey"
            columns: ["workspace_id", "updated_by"]
            isOneToOne: false
            referencedRelation: "time_members"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      time_tasks: {
        Row: {
          archived_at: string | null
          assignee_member_id: string | null
          canceled_at: string | null
          color_index: number | null
          completed_at: string | null
          created_at: string
          created_by: string | null
          creator_member_id: string | null
          cycle_id: string | null
          delegate_member_id: string | null
          deleted_at: string | null
          description: string | null
          direction_id: string | null
          due_date: string | null
          estimate: number | null
          id: string
          is_unplanned: boolean
          milestone_id: string | null
          number: number
          origin_draft_id: string | null
          parent_task_id: string | null
          priority: number
          project_id: string | null
          revision: number
          sort_order: number
          source_series_id: string | null
          started_at: string | null
          state_id: string
          team_id: string
          title: string
          unplanned_on: string | null
          updated_at: string
          updated_by: string | null
          workspace_id: string
        }
        Insert: {
          archived_at?: string | null
          assignee_member_id?: string | null
          canceled_at?: string | null
          color_index?: number | null
          completed_at?: string | null
          created_at?: string
          created_by?: string | null
          creator_member_id?: string | null
          cycle_id?: string | null
          delegate_member_id?: string | null
          deleted_at?: string | null
          description?: string | null
          direction_id?: string | null
          due_date?: string | null
          estimate?: number | null
          id?: string
          is_unplanned?: boolean
          milestone_id?: string | null
          number: number
          origin_draft_id?: string | null
          parent_task_id?: string | null
          priority?: number
          project_id?: string | null
          revision?: number
          sort_order?: number
          source_series_id?: string | null
          started_at?: string | null
          state_id: string
          team_id: string
          title: string
          unplanned_on?: string | null
          updated_at?: string
          updated_by?: string | null
          workspace_id: string
        }
        Update: {
          archived_at?: string | null
          assignee_member_id?: string | null
          canceled_at?: string | null
          color_index?: number | null
          completed_at?: string | null
          created_at?: string
          created_by?: string | null
          creator_member_id?: string | null
          cycle_id?: string | null
          delegate_member_id?: string | null
          deleted_at?: string | null
          description?: string | null
          direction_id?: string | null
          due_date?: string | null
          estimate?: number | null
          id?: string
          is_unplanned?: boolean
          milestone_id?: string | null
          number?: number
          origin_draft_id?: string | null
          parent_task_id?: string | null
          priority?: number
          project_id?: string | null
          revision?: number
          sort_order?: number
          source_series_id?: string | null
          started_at?: string | null
          state_id?: string
          team_id?: string
          title?: string
          unplanned_on?: string | null
          updated_at?: string
          updated_by?: string | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "time_tasks_assignee_fk"
            columns: ["workspace_id", "assignee_member_id"]
            isOneToOne: false
            referencedRelation: "time_members"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "time_tasks_author_fk"
            columns: ["workspace_id", "created_by"]
            isOneToOne: false
            referencedRelation: "time_members"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "time_tasks_creator_fk"
            columns: ["workspace_id", "creator_member_id"]
            isOneToOne: false
            referencedRelation: "time_members"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "time_tasks_delegate_fk"
            columns: ["workspace_id", "delegate_member_id"]
            isOneToOne: false
            referencedRelation: "time_members"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "time_tasks_direction_fk"
            columns: ["workspace_id", "project_id", "direction_id"]
            isOneToOne: false
            referencedRelation: "time_directions"
            referencedColumns: ["workspace_id", "project_id", "id"]
          },
          {
            foreignKeyName: "time_tasks_editor_fk"
            columns: ["workspace_id", "updated_by"]
            isOneToOne: false
            referencedRelation: "time_members"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "time_tasks_parent_fk"
            columns: ["workspace_id", "team_id", "parent_task_id"]
            isOneToOne: false
            referencedRelation: "time_tasks"
            referencedColumns: ["workspace_id", "team_id", "id"]
          },
          {
            foreignKeyName: "time_tasks_project_fk"
            columns: ["workspace_id", "project_id"]
            isOneToOne: false
            referencedRelation: "time_projects"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "time_tasks_scope_fk"
            columns: ["workspace_id", "team_id"]
            isOneToOne: false
            referencedRelation: "time_teams"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "time_tasks_state_fk"
            columns: ["workspace_id", "team_id", "state_id"]
            isOneToOne: false
            referencedRelation: "time_workflow_states"
            referencedColumns: ["workspace_id", "team_id", "id"]
          },
          {
            foreignKeyName: "time_tasks_workspace_id_source_series_id_fkey"
            columns: ["workspace_id", "source_series_id"]
            isOneToOne: false
            referencedRelation: "time_recurrence_series"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      time_team_key_history: {
        Row: {
          active_from: string
          key: string
          retired_at: string | null
          team_id: string
          workspace_id: string
        }
        Insert: {
          active_from?: string
          key: string
          retired_at?: string | null
          team_id: string
          workspace_id: string
        }
        Update: {
          active_from?: string
          key?: string
          retired_at?: string | null
          team_id?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "time_team_key_history_workspace_id_team_id_fkey"
            columns: ["workspace_id", "team_id"]
            isOneToOne: false
            referencedRelation: "time_teams"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      time_team_members: {
        Row: {
          created_at: string
          created_by: string | null
          joined_via: string
          member_id: string
          revision: number
          team_id: string
          team_role: string
          updated_at: string
          updated_by: string | null
          workspace_id: string
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          joined_via?: string
          member_id: string
          revision?: number
          team_id: string
          team_role?: string
          updated_at?: string
          updated_by?: string | null
          workspace_id: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          joined_via?: string
          member_id?: string
          revision?: number
          team_id?: string
          team_role?: string
          updated_at?: string
          updated_by?: string | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "time_team_members_workspace_id_created_by_fkey"
            columns: ["workspace_id", "created_by"]
            isOneToOne: false
            referencedRelation: "time_members"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "time_team_members_workspace_id_member_id_fkey"
            columns: ["workspace_id", "member_id"]
            isOneToOne: false
            referencedRelation: "time_members"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "time_team_members_workspace_id_team_id_fkey"
            columns: ["workspace_id", "team_id"]
            isOneToOne: false
            referencedRelation: "time_teams"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "time_team_members_workspace_id_updated_by_fkey"
            columns: ["workspace_id", "updated_by"]
            isOneToOne: false
            referencedRelation: "time_members"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      time_teams: {
        Row: {
          archived_at: string | null
          auto_archive_after_days: number | null
          auto_complete_parent: boolean
          auto_start_on_timer: boolean
          color_index: number
          created_at: string
          created_by: string | null
          description: string | null
          estimate_unit: string
          icon: string | null
          id: string
          is_private: boolean
          key: string
          name: string
          next_task_number: number
          parent_team_id: string | null
          revision: number
          sort_order: number
          subtask_close_policy: string
          subtask_max_depth: number
          time_zone: string | null
          triage_enabled: boolean
          updated_at: string
          updated_by: string | null
          workspace_id: string
        }
        Insert: {
          archived_at?: string | null
          auto_archive_after_days?: number | null
          auto_complete_parent?: boolean
          auto_start_on_timer?: boolean
          color_index?: number
          created_at?: string
          created_by?: string | null
          description?: string | null
          estimate_unit?: string
          icon?: string | null
          id?: string
          is_private?: boolean
          key: string
          name: string
          next_task_number?: number
          parent_team_id?: string | null
          revision?: number
          sort_order?: number
          subtask_close_policy?: string
          subtask_max_depth?: number
          time_zone?: string | null
          triage_enabled?: boolean
          updated_at?: string
          updated_by?: string | null
          workspace_id: string
        }
        Update: {
          archived_at?: string | null
          auto_archive_after_days?: number | null
          auto_complete_parent?: boolean
          auto_start_on_timer?: boolean
          color_index?: number
          created_at?: string
          created_by?: string | null
          description?: string | null
          estimate_unit?: string
          icon?: string | null
          id?: string
          is_private?: boolean
          key?: string
          name?: string
          next_task_number?: number
          parent_team_id?: string | null
          revision?: number
          sort_order?: number
          subtask_close_policy?: string
          subtask_max_depth?: number
          time_zone?: string | null
          triage_enabled?: boolean
          updated_at?: string
          updated_by?: string | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "time_teams_workspace_id_created_by_fkey"
            columns: ["workspace_id", "created_by"]
            isOneToOne: false
            referencedRelation: "time_members"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "time_teams_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "time_workspaces"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "time_teams_workspace_id_parent_team_id_fkey"
            columns: ["workspace_id", "parent_team_id"]
            isOneToOne: false
            referencedRelation: "time_teams"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "time_teams_workspace_id_updated_by_fkey"
            columns: ["workspace_id", "updated_by"]
            isOneToOne: false
            referencedRelation: "time_members"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      time_timer_state: {
        Row: {
          last_device_id: string | null
          member_id: string
          parallel_group_id: string
          primary_session_id: string
          revision: number
          status: string
          status_changed_at: string
          updated_at: string
          workspace_id: string
        }
        Insert: {
          last_device_id?: string | null
          member_id: string
          parallel_group_id: string
          primary_session_id: string
          revision?: number
          status: string
          status_changed_at: string
          updated_at?: string
          workspace_id: string
        }
        Update: {
          last_device_id?: string | null
          member_id?: string
          parallel_group_id?: string
          primary_session_id?: string
          revision?: number
          status?: string
          status_changed_at?: string
          updated_at?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "time_timer_state_workspace_id_member_id_fkey"
            columns: ["workspace_id", "member_id"]
            isOneToOne: false
            referencedRelation: "time_members"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "time_timer_state_workspace_id_member_id_primary_session_id_fkey"
            columns: ["workspace_id", "member_id", "primary_session_id"]
            isOneToOne: false
            referencedRelation: "time_work_sessions"
            referencedColumns: ["workspace_id", "member_id", "id"]
          },
        ]
      }
      time_tracking_requests: {
        Row: {
          domain: string
          entity_id: string | null
          member_id: string
          payload_digest: string
          request_id: string
          workspace_id: string
        }
        Insert: {
          domain: string
          entity_id?: string | null
          member_id: string
          payload_digest: string
          request_id: string
          workspace_id: string
        }
        Update: {
          domain?: string
          entity_id?: string | null
          member_id?: string
          payload_digest?: string
          request_id?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "time_tracking_requests_workspace_id_member_id_fkey"
            columns: ["workspace_id", "member_id"]
            isOneToOne: false
            referencedRelation: "time_members"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      time_weekly_goals: {
        Row: {
          completed_at: string | null
          continued_from_goal_id: string | null
          created_at: string
          created_by: string | null
          deleted_at: string | null
          id: string
          outcome_note: string | null
          period_closed_at: string | null
          period_review: Json | null
          project_id: string
          revision: number
          sort_order: number
          success_criterion: string | null
          title: string
          updated_at: string
          updated_by: string | null
          week_start: string
          workspace_id: string
        }
        Insert: {
          completed_at?: string | null
          continued_from_goal_id?: string | null
          created_at?: string
          created_by?: string | null
          deleted_at?: string | null
          id?: string
          outcome_note?: string | null
          period_closed_at?: string | null
          period_review?: Json | null
          project_id: string
          revision?: number
          sort_order?: number
          success_criterion?: string | null
          title: string
          updated_at?: string
          updated_by?: string | null
          week_start: string
          workspace_id: string
        }
        Update: {
          completed_at?: string | null
          continued_from_goal_id?: string | null
          created_at?: string
          created_by?: string | null
          deleted_at?: string | null
          id?: string
          outcome_note?: string | null
          period_closed_at?: string | null
          period_review?: Json | null
          project_id?: string
          revision?: number
          sort_order?: number
          success_criterion?: string | null
          title?: string
          updated_at?: string
          updated_by?: string | null
          week_start?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "time_catalog_weekly_goals_project_fk"
            columns: ["workspace_id", "project_id"]
            isOneToOne: false
            referencedRelation: "time_projects"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "time_weekly_goals_continued_from_goal_id_fkey"
            columns: ["continued_from_goal_id"]
            isOneToOne: true
            referencedRelation: "time_weekly_goals"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "time_weekly_goals_created_by_catalog"
            columns: ["workspace_id", "created_by"]
            isOneToOne: false
            referencedRelation: "time_members"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "time_weekly_goals_updated_by_catalog"
            columns: ["workspace_id", "updated_by"]
            isOneToOne: false
            referencedRelation: "time_members"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      time_work_intervals: {
        Row: {
          closed_reason: string | null
          created_at: string
          created_by: string | null
          deleted_at: string | null
          direction_id_snapshot: string | null
          direction_name_snapshot: string | null
          end_at: string | null
          hidden_by_session: boolean
          id: string
          is_edited: boolean
          is_time_approximate: boolean
          member_id: string
          needs_review: boolean
          parallel_group_id: string | null
          project_id_snapshot: string | null
          project_name_snapshot: string | null
          revision: number
          session_id: string
          source: string
          start_at: string
          task_id_snapshot: string | null
          task_identifier_snapshot: string | null
          task_title_snapshot: string | null
          team_id_snapshot: string | null
          team_name_snapshot: string | null
          tz: string
          updated_at: string
          updated_by: string | null
          workspace_id: string
        }
        Insert: {
          closed_reason?: string | null
          created_at?: string
          created_by?: string | null
          deleted_at?: string | null
          direction_id_snapshot?: string | null
          direction_name_snapshot?: string | null
          end_at?: string | null
          hidden_by_session?: boolean
          id?: string
          is_edited?: boolean
          is_time_approximate?: boolean
          member_id: string
          needs_review?: boolean
          parallel_group_id?: string | null
          project_id_snapshot?: string | null
          project_name_snapshot?: string | null
          revision?: number
          session_id: string
          source: string
          start_at: string
          task_id_snapshot?: string | null
          task_identifier_snapshot?: string | null
          task_title_snapshot?: string | null
          team_id_snapshot?: string | null
          team_name_snapshot?: string | null
          tz: string
          updated_at?: string
          updated_by?: string | null
          workspace_id: string
        }
        Update: {
          closed_reason?: string | null
          created_at?: string
          created_by?: string | null
          deleted_at?: string | null
          direction_id_snapshot?: string | null
          direction_name_snapshot?: string | null
          end_at?: string | null
          hidden_by_session?: boolean
          id?: string
          is_edited?: boolean
          is_time_approximate?: boolean
          member_id?: string
          needs_review?: boolean
          parallel_group_id?: string | null
          project_id_snapshot?: string | null
          project_name_snapshot?: string | null
          revision?: number
          session_id?: string
          source?: string
          start_at?: string
          task_id_snapshot?: string | null
          task_identifier_snapshot?: string | null
          task_title_snapshot?: string | null
          team_id_snapshot?: string | null
          team_name_snapshot?: string | null
          tz?: string
          updated_at?: string
          updated_by?: string | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "time_work_intervals_workspace_id_created_by_fkey"
            columns: ["workspace_id", "created_by"]
            isOneToOne: false
            referencedRelation: "time_members"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "time_work_intervals_workspace_id_member_id_session_id_fkey"
            columns: ["workspace_id", "member_id", "session_id"]
            isOneToOne: false
            referencedRelation: "time_work_sessions"
            referencedColumns: ["workspace_id", "member_id", "id"]
          },
          {
            foreignKeyName: "time_work_intervals_workspace_id_updated_by_fkey"
            columns: ["workspace_id", "updated_by"]
            isOneToOne: false
            referencedRelation: "time_members"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      time_work_sessions: {
        Row: {
          created_at: string
          created_by: string | null
          deleted_at: string | null
          finished_at: string | null
          id: string
          is_unplanned: boolean
          member_id: string
          note: string | null
          origin_draft_id: string | null
          parallel_group_id: string | null
          plan_id: string | null
          plan_snapshot: Json | null
          revision: number
          source: string
          started_at: string
          task_id: string | null
          title: string | null
          updated_at: string
          updated_by: string | null
          workspace_id: string
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          deleted_at?: string | null
          finished_at?: string | null
          id?: string
          is_unplanned: boolean
          member_id: string
          note?: string | null
          origin_draft_id?: string | null
          parallel_group_id?: string | null
          plan_id?: string | null
          plan_snapshot?: Json | null
          revision?: number
          source: string
          started_at: string
          task_id?: string | null
          title?: string | null
          updated_at?: string
          updated_by?: string | null
          workspace_id: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          deleted_at?: string | null
          finished_at?: string | null
          id?: string
          is_unplanned?: boolean
          member_id?: string
          note?: string | null
          origin_draft_id?: string | null
          parallel_group_id?: string | null
          plan_id?: string | null
          plan_snapshot?: Json | null
          revision?: number
          source?: string
          started_at?: string
          task_id?: string | null
          title?: string | null
          updated_at?: string
          updated_by?: string | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "time_work_sessions_plan_id_fkey"
            columns: ["plan_id"]
            isOneToOne: false
            referencedRelation: "time_plans"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "time_work_sessions_workspace_id_created_by_fkey"
            columns: ["workspace_id", "created_by"]
            isOneToOne: false
            referencedRelation: "time_members"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "time_work_sessions_workspace_id_member_id_fkey"
            columns: ["workspace_id", "member_id"]
            isOneToOne: false
            referencedRelation: "time_members"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "time_work_sessions_workspace_id_task_id_fkey"
            columns: ["workspace_id", "task_id"]
            isOneToOne: false
            referencedRelation: "time_tasks"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "time_work_sessions_workspace_id_updated_by_fkey"
            columns: ["workspace_id", "updated_by"]
            isOneToOne: false
            referencedRelation: "time_members"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      time_workflow_states: {
        Row: {
          color: string
          created_at: string
          created_by: string | null
          id: string
          is_duplicate_state: boolean
          is_type_default: boolean
          name: string
          position: number
          revision: number
          team_id: string
          type: string
          updated_at: string
          updated_by: string | null
          workspace_id: string
        }
        Insert: {
          color: string
          created_at?: string
          created_by?: string | null
          id?: string
          is_duplicate_state?: boolean
          is_type_default?: boolean
          name: string
          position: number
          revision?: number
          team_id: string
          type: string
          updated_at?: string
          updated_by?: string | null
          workspace_id: string
        }
        Update: {
          color?: string
          created_at?: string
          created_by?: string | null
          id?: string
          is_duplicate_state?: boolean
          is_type_default?: boolean
          name?: string
          position?: number
          revision?: number
          team_id?: string
          type?: string
          updated_at?: string
          updated_by?: string | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "time_workflow_states_workspace_id_created_by_fkey"
            columns: ["workspace_id", "created_by"]
            isOneToOne: false
            referencedRelation: "time_members"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "time_workflow_states_workspace_id_team_id_fkey"
            columns: ["workspace_id", "team_id"]
            isOneToOne: false
            referencedRelation: "time_teams"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "time_workflow_states_workspace_id_updated_by_fkey"
            columns: ["workspace_id", "updated_by"]
            isOneToOne: false
            referencedRelation: "time_members"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      time_workspaces: {
        Row: {
          auto_join_all_teams: boolean
          color_index: number
          created_at: string
          created_by: string | null
          default_locale: string
          default_team_id: string | null
          deleted_at: string | null
          description: string | null
          guest_access_enabled: boolean
          icon: string | null
          id: string
          invitations_enabled: boolean
          invite_policy: string
          member_time_visibility: string
          mode: string
          name: string
          revision: number
          slug: string
          team_creation_policy: string
          time_zone: string
          updated_at: string
          updated_by: string | null
          week_start: number
        }
        Insert: {
          auto_join_all_teams?: boolean
          color_index?: number
          created_at?: string
          created_by?: string | null
          default_locale?: string
          default_team_id?: string | null
          deleted_at?: string | null
          description?: string | null
          guest_access_enabled?: boolean
          icon?: string | null
          id?: string
          invitations_enabled?: boolean
          invite_policy?: string
          member_time_visibility?: string
          mode?: string
          name: string
          revision?: number
          slug: string
          team_creation_policy?: string
          time_zone?: string
          updated_at?: string
          updated_by?: string | null
          week_start?: number
        }
        Update: {
          auto_join_all_teams?: boolean
          color_index?: number
          created_at?: string
          created_by?: string | null
          default_locale?: string
          default_team_id?: string | null
          deleted_at?: string | null
          description?: string | null
          guest_access_enabled?: boolean
          icon?: string | null
          id?: string
          invitations_enabled?: boolean
          invite_policy?: string
          member_time_visibility?: string
          mode?: string
          name?: string
          revision?: number
          slug?: string
          team_creation_policy?: string
          time_zone?: string
          updated_at?: string
          updated_by?: string | null
          week_start?: number
        }
        Relationships: [
          {
            foreignKeyName: "time_workspaces_id_created_by_fkey"
            columns: ["id", "created_by"]
            isOneToOne: false
            referencedRelation: "time_members"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "time_workspaces_id_default_team_id_fkey"
            columns: ["id", "default_team_id"]
            isOneToOne: false
            referencedRelation: "time_teams"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "time_workspaces_id_updated_by_fkey"
            columns: ["id", "updated_by"]
            isOneToOne: false
            referencedRelation: "time_members"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      user_preferences: {
        Row: {
          auth_user_id: string
          checkup_notification_time: string
          checkup_notification_timezone: string | null
          created_at: string
          hidden_measurement_codes: Json
          overdue_reminder_interval_minutes: number
          updated_at: string
        }
        Insert: {
          auth_user_id: string
          checkup_notification_time?: string
          checkup_notification_timezone?: string | null
          created_at?: string
          hidden_measurement_codes?: Json
          overdue_reminder_interval_minutes?: number
          updated_at?: string
        }
        Update: {
          auth_user_id?: string
          checkup_notification_time?: string
          checkup_notification_timezone?: string | null
          created_at?: string
          hidden_measurement_codes?: Json
          overdue_reminder_interval_minutes?: number
          updated_at?: string
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      checkup_compute_next_due: {
        Args: { p_base_date: string; p_schedule: Json }
        Returns: string
      }
      checkup_recompute_next_due_for_item: {
        Args: { p_checkup_item_id: string }
        Returns: undefined
      }
      claim_medical_record: {
        Args: {
          p_lease_seconds?: number
          p_record_id: string
          p_run_id: string
          p_status: string
        }
        Returns: boolean
      }
      clear_future_med_dose_events: {
        Args: { p_auth_user_id: string; p_horizon_days?: number }
        Returns: number
      }
      clear_future_med_dose_events_for_person: {
        Args: { p_horizon_days?: number; p_person_id: string }
        Returns: number
      }
      convert_to_canonical_unit: {
        Args: { p_obs_code: string; p_unit: string; p_value: number }
        Returns: number
      }
      create_medication_refill_digests: {
        Args: { p_auth_user_id: string }
        Returns: number
      }
      create_medication_reminder_digests: {
        Args: { p_now_timestamptz?: string }
        Returns: undefined
      }
      find_body_site_by_text: {
        Args: { p_lang?: string; p_text: string }
        Returns: {
          id: string
          site_code: string
        }[]
      }
      find_finding_type_by_text: {
        Args: { p_lang?: string; p_text: string }
        Returns: {
          finding_code: string
          id: string
        }[]
      }
      find_observation_by_synonym: {
        Args: { p_lang?: string; p_text: string }
        Returns: string
      }
      generate_med_dose_events_for_horizon: {
        Args: {
          p_auth_user_id: string
          p_horizon_days?: number
          p_timezone: string
        }
        Returns: number
      }
      generate_med_dose_events_for_horizon_for_person: {
        Args: {
          p_horizon_days?: number
          p_person_id: string
          p_timezone: string
        }
        Returns: number
      }
      generate_med_dose_events_for_person_ids: {
        Args: {
          p_horizon_days?: number
          p_person_ids: string[]
          p_timezone: string
        }
        Returns: number
      }
      get_checkup_notification_payload_for_person: {
        Args: {
          p_date: string
          p_notification_time: string
          p_person_id: string
          p_timezone: string
        }
        Returns: {
          body: string
          person_id: string
          scheduled_at: string
          title: string
          url: string
          window_end: string
          window_start: string
        }[]
      }
      get_checkups_for_condition: {
        Args: { p_condition_id: string }
        Returns: {
          category: Database["public"]["Enums"]["checkup_category"]
          created_at: string
          id: string
          next_due_at: string | null
          notes: string | null
          person_id: string
          planned_on: string | null
          reminder_days_before: number[]
          schedule: Json
          status: Database["public"]["Enums"]["checkup_item_status"]
          title: string
          updated_at: string
          why_links: Json | null
          why_text: string | null
        }[]
        SetofOptions: {
          from: "*"
          to: "checkup_items"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      get_medication_dose_reminder_payload_for_person: {
        Args: {
          p_now_timestamptz: string
          p_person_id: string
          p_timezone?: string
        }
        Returns: {
          amount: string
          body: string
          dose_event_id: string
          medication_name: string
          scheduled_at: string
          time_str: string
          title: string
          unit: string
          url: string
          window_end: string
          window_start: string
        }[]
      }
      get_medication_refill_snooze: {
        Args: { p_regimen_id: string }
        Returns: string
      }
      get_money_merchant_default_categories: {
        Args: { p_payer_person_id: string }
        Returns: {
          category_id: string
          merchant_name: string
        }[]
      }
      get_person_conditions_with_history: {
        Args: { p_person_id: string }
        Returns: {
          code: string
          created_at: string
          current_status: string
          first_mentioned_date: string
          icd_name_en: string
          icd_name_ru: string
          id: string
          last_mentioned_date: string
          mention_count: number
          name: string
          notes: string
          onset_date: string
          person_id: string
          resolved_date: string
          updated_at: string
        }[]
      }
      get_record_conditions: {
        Args: { p_record_id: string }
        Returns: {
          condition_code: string
          condition_current_status: string
          condition_icd_name_en: string
          condition_icd_name_ru: string
          condition_id: string
          condition_name: string
          condition_notes: string
          condition_onset_date: string
          condition_resolved_date: string
          confidence: number
          created_at: string
          id: string
          is_llm_extracted: boolean
          is_proposal: boolean
          is_user_verified: boolean
          record_id: string
          review_decision: string
          source_anchor: string
          status_in_record: string
          supporting_obs_code: string
        }[]
      }
      get_record_findings: {
        Args: { p_record_id: string }
        Returns: {
          body_site_id: string
          body_site_text: string
          catalog_finding_name_en: string
          catalog_finding_name_ru: string
          catalog_site_name_en: string
          catalog_site_name_ru: string
          confidence: number
          count: number
          created_at: string
          description: string
          finding_code: string
          finding_date: string
          finding_type_id: string
          finding_type_text: string
          histology: string
          id: string
          is_llm_extracted: boolean
          is_user_verified: boolean
          laterality: string
          morphology: string
          person_id: string
          record_id: string
          severity: string
          site_code: string
          size_mm: number
          source_anchor: string
        }[]
      }
      get_record_observations: {
        Args: { p_record_id: string }
        Returns: {
          catalog_canonical_unit: string
          catalog_id: string
          catalog_name_en: string
          catalog_name_ru: string
          confidence: number
          created_at: string
          default_ref_high: number
          default_ref_low: number
          id: string
          is_applied: boolean
          is_llm_extracted: boolean
          is_user_verified: boolean
          obs_code: string
          obs_name: string
          record_id: string
          ref_range_high: number
          ref_range_low: number
          ref_range_text: string
          status: string
          unit: string
          unit_canonical: string
          value_canonical: number
          value_numeric: number
          value_text: string
        }[]
      }
      get_routed_persons_for_recipient: {
        Args: { p_recipient_user_id: string }
        Returns: {
          custom_prefix: string
          person_id: string
          person_name: string
          person_owner_user_id: string
        }[]
      }
      is_allowed_user: { Args: never; Returns: boolean }
      is_owner_of_person: { Args: { p_person_id: string }; Returns: boolean }
      mark_dose_skipped: {
        Args: { p_dose_event_id: string; p_note?: string }
        Returns: undefined
      }
      mark_dose_taken: {
        Args: { p_dose_event_id: string; p_note?: string; p_taken_at?: string }
        Returns: undefined
      }
      med_regimen_search_text: {
        Args: { r: Database["public"]["Tables"]["med_regimens"]["Row"] }
        Returns: string
      }
      money_apply_category_rule_pipeline: {
        Args: {
          p_force_overwrite_locked?: boolean
          p_line_item_ids: string[]
          p_person_id?: string
          p_trigger_source?: string
        }
        Returns: Json
      }
      money_apply_category_rule_pipeline_for_date_range: {
        Args: {
          p_force_overwrite_locked?: boolean
          p_from: string
          p_person_id: string
          p_to: string
        }
        Returns: Json
      }
      money_apply_category_rule_pipeline_for_transaction: {
        Args: {
          p_force_overwrite_locked?: boolean
          p_person_id?: string
          p_transaction_id: string
        }
        Returns: Json
      }
      money_evaluate_category_rule_filter: {
        Args: {
          p_context: Json
          p_current_canonical_system_key: string
          p_current_category_id: string
          p_filter: Json
        }
        Returns: boolean
      }
      money_get_budget_report: {
        Args: {
          p_month_start?: string
          p_person_id: string
          p_report_currency?: string
        }
        Returns: {
          actual_expense: number
          actual_income: number
          actual_net: number
          category_rows: Json
          fx_status: Json
          net_variance: number
          report_currency: string
          report_month_end: string
          report_month_start: string
          root_category_rows: Json
          target_expense: number
          target_income: number
          target_net: number
          trend_points: Json
        }[]
      }
      money_get_category_rule_context: {
        Args: { p_line_item_id: string; p_person_id?: string }
        Returns: Json
      }
      money_get_category_rule_debug: {
        Args: { p_limit?: number; p_line_item_id: string }
        Returns: Json
      }
      money_get_spending_report: {
        Args: {
          p_account_ids?: string[]
          p_brand_id?: string
          p_category_id?: string
          p_end: string
          p_merchant_name?: string
          p_person_id: string
          p_report_currency?: string
          p_start: string
          p_today?: string
        }
        Returns: Json
      }
      money_list_line_item_discrepancies: {
        Args: { p_min_delta?: number; p_person_id: string }
        Returns: {
          amount: number
          delta: number
          line_items_sum: number
          merchant_name: string
          posted_at: string
          transaction_id: string
        }[]
      }
      money_list_transactions_feed: {
        Args: {
          p_account_ids?: string[]
          p_amount_max?: number
          p_amount_min?: number
          p_amount_sign?: string
          p_category_ids?: string[]
          p_from?: string
          p_include_line_items?: boolean
          p_include_raw_payload?: boolean
          p_limit?: number
          p_offset?: number
          p_payer_person_id: string
          p_search?: string
          p_statuses?: Database["public"]["Enums"]["money_transaction_status"][]
          p_to?: string
          p_transaction_types?: Database["public"]["Enums"]["money_transaction_type"][]
          p_transfer_filter?: string
        }
        Returns: {
          account_id: string
          account_kind: string
          account_label: string
          amount: number
          brand_id: string
          card_id: string
          card_label: string
          card_last4: string
          cashback_amount: number
          cashback_currency: string
          category_ids: string[]
          comment: string
          created_at: string
          currency: string
          external_id: string
          id: string
          is_transfer: boolean
          line_item_count: number
          line_item_titles: string[]
          line_items: Json
          mcc: string
          merchant_name: string
          money_cards: Json
          operation_icon_url: string
          payer_person_id: string
          posted_at: string
          raw_payload: Json
          receipt_enrichment_status: string
          receipt_request_key: string
          source: string
          source_category_id: string
          source_category_name: string
          source_comment: string
          status: Database["public"]["Enums"]["money_transaction_status"]
          total_count: number
          transaction_type: Database["public"]["Enums"]["money_transaction_type"]
          transfer_group_id: string
        }[]
      }
      money_normalize_transfer_text: {
        Args: { p_text: string }
        Returns: string
      }
      money_person_self_transfer_variants: {
        Args: { p_person_id: string }
        Returns: {
          normalized_alias: string
        }[]
      }
      money_preview_category_rule_pipeline: {
        Args: {
          p_line_item_id: string
          p_person_id?: string
          p_rule_ids?: string[]
        }
        Returns: Json
      }
      money_reassign_card_account: {
        Args: { p_card_id: string; p_target_account_id: string }
        Returns: {
          merged: boolean
          moved_transactions_count: number
          resulting_card_id: string
        }[]
      }
      money_resolve_fx_rate: {
        Args: {
          p_rate_date: string
          p_source_currency: string
          p_target_currency: string
        }
        Returns: {
          effective_rate_date: string
          is_exact: boolean
          rate: number
        }[]
      }
      money_rollback_import_batch: {
        Args: { p_batch_id: string }
        Returns: Json
      }
      money_run_category_rule_pipeline_internal: {
        Args: {
          p_force_overwrite_locked?: boolean
          p_line_item_id: string
          p_person_id?: string
          p_rule_ids?: string[]
          p_save?: boolean
          p_trigger_source?: string
        }
        Returns: Json
      }
      money_search_line_items: {
        Args: {
          p_from?: string
          p_limit?: number
          p_offset?: number
          p_payer_person_id: string
          p_query: string
          p_to?: string
        }
        Returns: {
          account_id: string
          account_kind: string
          account_label: string
          amount: number
          created_at: string
          currency: string
          id: string
          line_item_count: number
          matching_line_items: Json
          merchant_name: string
          posted_at: string
          total_count: number
        }[]
      }
      money_seed_canonical_categories: { Args: never; Returns: undefined }
      money_seed_category_rule_mappings: { Args: never; Returns: undefined }
      money_transaction_feed_summary: {
        Args: {
          p_account_ids?: string[]
          p_amount_sign?: string
          p_category_ids?: string[]
          p_from?: string
          p_payer_person_id: string
          p_search?: string
          p_statuses?: Database["public"]["Enums"]["money_transaction_status"][]
          p_to?: string
          p_transaction_types?: Database["public"]["Enums"]["money_transaction_type"][]
          p_transfer_filter?: string
        }
        Returns: {
          currency: string
          total_count: number
          total_negative_amount: number
          total_positive_amount: number
        }[]
      }
      money_update_transaction_with_lines: {
        Args: { p_line_items: Json; p_transaction_id: string; p_updates: Json }
        Returns: Json
      }
      money_upsert_transactions_batch: {
        Args: { p_batch_id: string; p_payer_person_id: string; p_rows: Json }
        Returns: Json
      }
      release_abandoned_record_processing: {
        Args: { p_lease_seconds?: number; p_structuring_lease_seconds?: number }
        Returns: number
      }
      renew_medical_record_claim: {
        Args: { p_record_id: string; p_run_id: string }
        Returns: boolean
      }
      run_med_event_generation_for_all_users: {
        Args: { p_horizon_days?: number }
        Returns: {
          auth_user_id: string
          events_generated: number
          refill_digests_created: number
        }[]
      }
      run_money_fx_sync_http: { Args: never; Returns: undefined }
      run_notifications_cron_http: { Args: never; Returns: undefined }
      run_time_calendar_sync_http: { Args: never; Returns: undefined }
      search_medical_records: {
        Args: {
          p_limit?: number
          p_offset?: number
          p_person_id?: string
          p_record_type?: Database["public"]["Enums"]["record_type"]
          p_status?: Database["public"]["Enums"]["record_status"]
          p_statuses?: string[]
          search_query?: string
        }
        Returns: {
          attachment_count: number
          created_at: string
          created_by_user_id: string
          id: string
          llm_keywords: string[]
          llm_summary: string
          notes: string
          ocr_text: string
          person_id: string
          record_date: string
          record_type: Database["public"]["Enums"]["record_type"]
          removed_at: string
          search_rank: number
          status: Database["public"]["Enums"]["record_status"]
          title: string
          updated_at: string
        }[]
      }
      set_medication_refill_snooze: {
        Args: { p_regimen_id: string; p_snooze_until: string }
        Returns: string
      }
      snooze_dose: {
        Args: {
          p_auth_user_id: string
          p_dose_event_id: string
          p_minutes_from_now?: number
        }
        Returns: undefined
      }
      time_access_event: {
        Args: {
          p_action: string
          p_actor: string
          p_after: Json
          p_before: Json
          p_target: string
          p_type: string
          p_workspace_id: string
        }
        Returns: undefined
      }
      time_add_member: {
        Args: {
          p_email: string
          p_role?: string
          p_team_ids?: string[]
          p_workspace_id: string
        }
        Returns: string
      }
      time_add_task_relation: {
        Args: {
          p_expected_revision: number
          p_related_task_id: string
          p_task_id: string
          p_type: string
          p_workspace_id: string
        }
        Returns: string
      }
      time_agent_consent_is_live: {
        Args: {
          p_agent_id: string
          p_sponsor_id: string
          p_team_id: string
          p_workspace_id: string
        }
        Returns: boolean
      }
      time_agent_create_draft: {
        Args: {
          p_client_token?: string
          p_ops: Json
          p_rationale?: string
          p_supersedes_draft_id?: string
          p_title: string
          p_workspace_id: string
        }
        Returns: {
          agent_member_id: string
          apply_group_id: string | null
          attention: string
          client_token: string | null
          confirm_preview_hash: string | null
          confirm_request_id: string | null
          created_at: string
          decided_at: string | null
          decided_by_member_id: string | null
          decision_note: string | null
          expires_at: string
          grant_id: string | null
          id: string
          ops_applied: number
          ops_skipped: number
          ops_total: number
          payload_hash: string
          rationale: string | null
          revision: number
          sponsor_member_id: string
          status: string
          status_reason: string | null
          supersedes_draft_id: string | null
          title: string
          workspace_id: string
        }
        SetofOptions: {
          from: "*"
          to: "time_drafts"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      time_agent_withdraw_draft: {
        Args: {
          p_draft_id: string
          p_expected_revision: number
          p_workspace_id: string
        }
        Returns: {
          agent_member_id: string
          apply_group_id: string | null
          attention: string
          client_token: string | null
          confirm_preview_hash: string | null
          confirm_request_id: string | null
          created_at: string
          decided_at: string | null
          decided_by_member_id: string | null
          decision_note: string | null
          expires_at: string
          grant_id: string | null
          id: string
          ops_applied: number
          ops_skipped: number
          ops_total: number
          payload_hash: string
          rationale: string | null
          revision: number
          sponsor_member_id: string
          status: string
          status_reason: string | null
          supersedes_draft_id: string | null
          title: string
          workspace_id: string
        }
        SetofOptions: {
          from: "*"
          to: "time_drafts"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      time_append_activity: {
        Args: {
          p_changes?: Json
          p_context?: Json
          p_entity_id: string
          p_event_type: string
          p_group_id?: string
          p_group_kind?: string
          p_revision_after?: number
          p_team_id: string
          p_undo_of_id?: string
          p_workspace_id: string
        }
        Returns: string
      }
      time_apply_catalog_trash: {
        Args: {
          p_bundle: boolean
          p_expected_revision: number
          p_id: string
          p_keep_tasks: boolean
          p_kind: string
          p_restore: boolean
          p_workspace_id: string
        }
        Returns: undefined
      }
      time_apply_goal_action: {
        Args: {
          p_action: string
          p_direction_ids?: string[]
          p_expected_continuation_id?: string
          p_expected_continuation_revision?: number
          p_expected_revision: number
          p_goal_id: string
          p_note?: string
          p_task_ids?: string[]
          p_workspace_id: string
        }
        Returns: {
          continuation_goal_id: string
          revision: number
        }[]
      }
      time_apply_notification_action: {
        Args: {
          p_action: string
          p_notification_ids: string[]
          p_snoozed_until?: string
          p_workspace_id: string
        }
        Returns: undefined
      }
      time_apply_plan_action: {
        Args: {
          p_action: Json
          p_expected_revision: number
          p_plan_id: string
          p_workspace_id: string
        }
        Returns: {
          canceled_at: string | null
          closed_by_event_id: string | null
          completed_at: string | null
          created_at: string
          created_by: string | null
          deleted_at: string | null
          duration_minutes: number | null
          estimate_minutes: number | null
          hidden_by_series: boolean
          id: string
          is_exception: boolean
          is_read_only: boolean
          kind: string
          location: string | null
          member_id: string
          notes: string | null
          occurrence_date: string | null
          plan_date: string
          priority_override: number | null
          reminder_schedule_changed_at: string
          revision: number
          series_id: string | null
          sort_order: number
          source: string
          span_days: number
          starts_at: string | null
          task_id: string | null
          team_id: string
          time_mode: string
          time_zone: string
          title: string | null
          updated_at: string
          updated_by: string | null
          visibility: string
          workspace_id: string
        }
        SetofOptions: {
          from: "*"
          to: "time_plans"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      time_apply_series_action: {
        Args: {
          p_action: Json
          p_expected_revision: number
          p_series_id: string
          p_workspace_id: string
        }
        Returns: {
          anchor_date: string
          created_at: string
          created_by: string
          deleted_at: string | null
          direction_id: string | null
          duration_minutes: number | null
          enabled: boolean
          end_count: number | null
          end_date: string | null
          end_kind: string
          estimate_minutes: number | null
          frequency: string
          id: string
          interval: number
          kind: string
          location: string | null
          materialized_through: string | null
          member_id: string
          month_ordinal: number | null
          monthly_pattern: string | null
          notes: string | null
          preset: string
          priority_override: number | null
          project_id: string | null
          revision: number
          split_from_series_id: string | null
          start_time: string | null
          task_defaults: Json
          task_priority: number
          team_id: string
          time_mode: string
          time_zone: string
          title: string
          updated_at: string
          updated_by: string
          weekdays: number[]
          workspace_id: string
        }
        SetofOptions: {
          from: "*"
          to: "time_recurrence_series"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      time_apply_task_batch_item: {
        Args: {
          p_action: Json
          p_actor: string
          p_task: Database["public"]["Tables"]["time_tasks"]["Row"]
          p_workspace_id: string
        }
        Returns: undefined
      }
      time_apply_timer_command: {
        Args: {
          p_action: Json
          p_expected_revision: number
          p_request_id: string
          p_workspace_id: string
        }
        Returns: Json
      }
      time_apply_work_action: {
        Args: {
          p_action: Json
          p_expected_revision: number
          p_target_id: string
          p_workspace_id: string
        }
        Returns: Json
      }
      time_apply_work_session_action: {
        Args: {
          p_action: Json
          p_actor: string
          p_expected_revision: number
          p_target_id: string
          p_workspace_id: string
        }
        Returns: Json
      }
      time_attach_task_project: {
        Args: {
          p_actor: string
          p_direction_id: string
          p_project_id: string
          p_team_id: string
          p_workspace_id: string
        }
        Returns: undefined
      }
      time_audit_report_export: {
        Args: {
          p_filter: Json
          p_format: string
          p_from: string
          p_row_count: number
          p_to: string
          p_workspace_id: string
        }
        Returns: string
      }
      time_backfill_series: {
        Args: { p_through: string; p_workspace_id: string }
        Returns: number
      }
      time_batch_tasks: {
        Args: { p_action: Json; p_items: Json; p_workspace_id: string }
        Returns: Json
      }
      time_bootstrap_family: {
        Args: { p_owner_email?: string }
        Returns: string
      }
      time_build_draft_preview: {
        Args: {
          p_draft: Database["public"]["Tables"]["time_drafts"]["Row"]
          p_op_keys: string[]
        }
        Returns: Json
      }
      time_calendar_accept_webhook: {
        Args: {
          p_channel_id: string
          p_message_number: string
          p_resource_id: string
        }
        Returns: boolean
      }
      time_calendar_attach_plan: {
        Args: {
          p_calendar: Database["public"]["Tables"]["time_calendar_calendars"]["Row"]
          p_plan: Database["public"]["Tables"]["time_plans"]["Row"]
          p_settings: Json
        }
        Returns: string
      }
      time_calendar_attention: {
        Args: { p_workspace_id: string }
        Returns: Json
      }
      time_calendar_connect_complete: {
        Args: {
          p_consent_id: string
          p_enc_nonce: string
          p_granted_scopes: string[]
          p_key_version: number
          p_label: string
          p_provider_account_id: string
          p_refresh_token_enc: string
        }
        Returns: Json
      }
      time_calendar_connect_consume: {
        Args: { p_state_hash: string }
        Returns: Json
      }
      time_calendar_connect_start: {
        Args: {
          p_access_mode: string
          p_account_id?: string
          p_pkce_verifier: string
          p_state_hash: string
          p_workspace_id: string
        }
        Returns: string
      }
      time_calendar_delete_event: {
        Args: {
          p_link_id: string
          p_send_updates?: string
          p_workspace_id: string
        }
        Returns: undefined
      }
      time_calendar_detach: {
        Args: { p_link_id: string; p_workspace_id: string }
        Returns: undefined
      }
      time_calendar_detach_link: {
        Args: { p_link_id: string; p_reason: string }
        Returns: undefined
      }
      time_calendar_disconnect: {
        Args: {
          p_account_id: string
          p_keep_imported?: boolean
          p_workspace_id: string
        }
        Returns: undefined
      }
      time_calendar_group_keys: { Args: { p_group: string }; Returns: string[] }
      time_calendar_groups_equal: {
        Args: { p_group: string; p_left: Json; p_right: Json }
        Returns: boolean
      }
      time_calendar_human: { Args: { p_workspace_id: string }; Returns: string }
      time_calendar_list_accounts: {
        Args: { p_workspace_id: string }
        Returns: Json
      }
      time_calendar_list_calendars: {
        Args: { p_workspace_id: string }
        Returns: Json
      }
      time_calendar_loaded_ranges: {
        Args: { p_calendar_id: string }
        Returns: Json
      }
      time_calendar_mark_remote_deleted: {
        Args: { p_link_id: string }
        Returns: undefined
      }
      time_calendar_member_zone: {
        Args: { p_member_id: string; p_workspace_id: string }
        Returns: string
      }
      time_calendar_merge_event: {
        Args: {
          p_calendar: Database["public"]["Tables"]["time_calendar_calendars"]["Row"]
          p_event: Json
          p_worker_id: string
        }
        Returns: string
      }
      time_calendar_owner_account: {
        Args: { p_account_id: string; p_workspace_id: string }
        Returns: {
          access_mode: string
          calendar_list_sync_token: string | null
          connected_at: string
          consecutive_failures: number
          granted_scopes: string[]
          id: string
          label: string
          last_attempt_at: string | null
          last_calendar_list_at: string | null
          last_success_at: string | null
          lease_expires_at: string | null
          member_id: string
          next_attempt_at: string
          paused_at: string | null
          provider: string
          provider_account_id: string
          settings: Json
          status: string
          status_detail: string | null
          worker_id: string | null
          workspace_id: string
        }
        SetofOptions: {
          from: "*"
          to: "time_calendar_accounts"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      time_calendar_owner_link: {
        Args: { p_link_id: string; p_workspace_id: string }
        Returns: {
          baseline: Json
          calendar_id: string
          can_write: boolean
          conflict: Json | null
          detached_at: string | null
          detached_reason: string | null
          error_code: string | null
          id: string
          last_pulled_at: string | null
          last_pushed_at: string | null
          local_revision: number | null
          member_id: string
          origin: string
          original_start: string | null
          plan_id: string | null
          provider_event_id: string
          recurring_event_id: string | null
          remote_etag: string | null
          state: string
          workspace_id: string
        }
        SetofOptions: {
          from: "*"
          to: "time_calendar_links"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      time_calendar_patch: {
        Args: { p_baseline: Json; p_excluded?: string[]; p_local: Json }
        Returns: Json
      }
      time_calendar_pause: {
        Args: { p_account_id: string; p_workspace_id: string }
        Returns: undefined
      }
      time_calendar_plan_snapshot: {
        Args: {
          p_plan: Database["public"]["Tables"]["time_plans"]["Row"]
          p_settings: Json
        }
        Returns: Json
      }
      time_calendar_queue: {
        Args: {
          p_link: Database["public"]["Tables"]["time_calendar_links"]["Row"]
          p_op: string
          p_payload: Json
          p_revision: number
          p_send_updates?: string
        }
        Returns: undefined
      }
      time_calendar_range: {
        Args: {
          p_from: string
          p_member_id?: string
          p_to: string
          p_workspace_id: string
        }
        Returns: Json
      }
      time_calendar_range_eligible: {
        Args: {
          p_calendar: Database["public"]["Tables"]["time_calendar_calendars"]["Row"]
        }
        Returns: boolean
      }
      time_calendar_range_horizon: {
        Args: { p_zone: string }
        Returns: unknown
      }
      time_calendar_read_level: {
        Args: { p_plan: Database["public"]["Tables"]["time_plans"]["Row"] }
        Returns: string
      }
      time_calendar_recreate_event: {
        Args: { p_link_id: string; p_workspace_id: string }
        Returns: string
      }
      time_calendar_remove_imports: {
        Args: {
          p_calendar_id: string
          p_keep_imported: boolean
          p_reason: string
        }
        Returns: undefined
      }
      time_calendar_request_range: {
        Args: { p_from: string; p_to: string; p_workspace_id: string }
        Returns: Json
      }
      time_calendar_resolve_conflict: {
        Args: {
          p_choice: string
          p_group: string
          p_link_id: string
          p_workspace_id: string
        }
        Returns: undefined
      }
      time_calendar_resolve_deletions: {
        Args: {
          p_apply: boolean
          p_calendar_id: string
          p_workspace_id: string
        }
        Returns: undefined
      }
      time_calendar_resume: {
        Args: { p_account_id: string; p_workspace_id: string }
        Returns: undefined
      }
      time_calendar_set_export: {
        Args: {
          p_calendar_id?: string
          p_enabled: boolean
          p_plan_id: string
          p_workspace_id: string
        }
        Returns: string
      }
      time_calendar_snapshot_group: {
        Args: { p_group: string; p_snapshot: Json }
        Returns: Json
      }
      time_calendar_sync_now: {
        Args: { p_account_id: string; p_workspace_id: string }
        Returns: undefined
      }
      time_calendar_update_account: {
        Args: { p_account_id: string; p_patch: Json; p_workspace_id: string }
        Returns: Json
      }
      time_calendar_update_calendar: {
        Args: { p_calendar_id: string; p_patch: Json; p_workspace_id: string }
        Returns: undefined
      }
      time_calendar_visibility: {
        Args: { p_google_visibility: string; p_share_mode: string }
        Returns: string
      }
      time_calendar_worker_account: {
        Args: { p_account_id: string; p_worker_id: string }
        Returns: {
          access_mode: string
          calendar_list_sync_token: string | null
          connected_at: string
          consecutive_failures: number
          granted_scopes: string[]
          id: string
          label: string
          last_attempt_at: string | null
          last_calendar_list_at: string | null
          last_success_at: string | null
          lease_expires_at: string | null
          member_id: string
          next_attempt_at: string
          paused_at: string | null
          provider: string
          provider_account_id: string
          settings: Json
          status: string
          status_detail: string | null
          worker_id: string | null
          workspace_id: string
        }
        SetofOptions: {
          from: "*"
          to: "time_calendar_accounts"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      time_calendar_worker_calendar_error: {
        Args: {
          p_calendar_id: string
          p_error_code: string
          p_worker_id: string
        }
        Returns: undefined
      }
      time_calendar_worker_channels: {
        Args: { p_account_id: string; p_worker_id: string }
        Returns: Json
      }
      time_calendar_worker_claim: {
        Args: { p_limit?: number; p_worker_id: string }
        Returns: Json
      }
      time_calendar_worker_claim_outbox: {
        Args: { p_account_id: string; p_worker_id: string }
        Returns: Json
      }
      time_calendar_worker_complete_outbox: {
        Args: {
          p_error_code?: string
          p_event?: Json
          p_outbox_id: string
          p_retry_at?: string
          p_worker_id: string
        }
        Returns: undefined
      }
      time_calendar_worker_finish: {
        Args: {
          p_account_id: string
          p_error_code?: string
          p_retry_at?: string
          p_status?: string
          p_worker_id: string
        }
        Returns: undefined
      }
      time_calendar_worker_ingest: {
        Args: {
          p_calendar_id: string
          p_events: Json
          p_full_sync_time_min: string
          p_next_page_token: string
          p_next_sync_token: string
          p_warning_count?: number
          p_window_from: string
          p_window_to: string
          p_worker_id: string
        }
        Returns: Json
      }
      time_calendar_worker_ingest_range: {
        Args: {
          p_events: Json
          p_next_page_token: string
          p_request_id: string
          p_warning_count?: number
          p_worker_id: string
        }
        Returns: undefined
      }
      time_calendar_worker_operation: {
        Args: { p_outbox_id: string }
        Returns: Json
      }
      time_calendar_worker_prepare_patch: {
        Args: { p_event: Json; p_outbox_id: string; p_worker_id: string }
        Returns: Json
      }
      time_calendar_worker_range_for_update: {
        Args: { p_request_id: string; p_worker_id: string }
        Returns: {
          calendar_id: string
          completed_at: string | null
          days: unknown
          id: string
          member_time_zone: string
          page_token: string | null
          requested_at: string
        }
        SetofOptions: {
          from: "*"
          to: "time_calendar_range_requests"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      time_calendar_worker_ranges: {
        Args: { p_account_id: string; p_worker_id: string }
        Returns: Json
      }
      time_calendar_worker_reset_cursor: {
        Args: { p_calendar_id: string; p_worker_id: string }
        Returns: undefined
      }
      time_calendar_worker_reset_range: {
        Args: { p_request_id: string; p_worker_id: string }
        Returns: undefined
      }
      time_calendar_worker_series: {
        Args: { p_calendar_id: string; p_worker_id: string }
        Returns: Json
      }
      time_calendar_worker_set_channel: {
        Args: {
          p_account_id: string
          p_calendar_id: string
          p_channel_id: string
          p_expires_at: string
          p_resource_id: string
          p_worker_id: string
        }
        Returns: undefined
      }
      time_calendar_worker_update_calendars: {
        Args: { p_account_id: string; p_calendars: Json; p_worker_id: string }
        Returns: Json
      }
      time_calendar_write_plan: {
        Args: {
          p_calendar: Database["public"]["Tables"]["time_calendar_calendars"]["Row"]
          p_event: Database["public"]["Tables"]["time_calendar_events"]["Row"]
          p_fields: Json
          p_plan: Database["public"]["Tables"]["time_plans"]["Row"]
          p_read_only: boolean
          p_restore: boolean
        }
        Returns: {
          canceled_at: string | null
          closed_by_event_id: string | null
          completed_at: string | null
          created_at: string
          created_by: string | null
          deleted_at: string | null
          duration_minutes: number | null
          estimate_minutes: number | null
          hidden_by_series: boolean
          id: string
          is_exception: boolean
          is_read_only: boolean
          kind: string
          location: string | null
          member_id: string
          notes: string | null
          occurrence_date: string | null
          plan_date: string
          priority_override: number | null
          reminder_schedule_changed_at: string
          revision: number
          series_id: string | null
          sort_order: number
          source: string
          span_days: number
          starts_at: string | null
          task_id: string | null
          team_id: string
          time_mode: string
          time_zone: string
          title: string | null
          updated_at: string
          updated_by: string | null
          visibility: string
          workspace_id: string
        }
        SetofOptions: {
          from: "*"
          to: "time_plans"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      time_can_edit_project: {
        Args: { p_project_id: string }
        Returns: boolean
      }
      time_can_manage_team: { Args: { p_team_id: string }; Returns: boolean }
      time_can_read_deleted_catalog: {
        Args: { p_id: string; p_kind: string }
        Returns: boolean
      }
      time_can_read_draft: { Args: { p_draft_id: string }; Returns: boolean }
      time_can_read_label: { Args: { p_label_id: string }; Returns: boolean }
      time_can_read_live_task: { Args: { p_task_id: string }; Returns: boolean }
      time_can_read_notification: {
        Args: { p_notification_id: string }
        Returns: boolean
      }
      time_can_read_project: {
        Args: { p_project_id: string }
        Returns: boolean
      }
      time_can_read_task: { Args: { p_task_id: string }; Returns: boolean }
      time_can_read_work: {
        Args: { p_member_id: string; p_team_id: string; p_workspace_id: string }
        Returns: boolean
      }
      time_can_read_work_session: {
        Args: { p_session_id: string }
        Returns: boolean
      }
      time_candidate: { Args: { p_email: string }; Returns: string }
      time_catalog_batch: {
        Args: {
          p_batch_at: string
          p_id: string
          p_include_all: boolean
          p_kind: string
          p_workspace_id: string
        }
        Returns: {
          depth: number
          item_id: string
          item_kind: string
        }[]
      }
      time_catalog_item: {
        Args: {
          p_expected_revision: number
          p_id: string
          p_in_trash: boolean
          p_kind: string
          p_workspace_id: string
        }
        Returns: Json
      }
      time_catalog_lane: {
        Args: {
          p_kind: string
          p_parent_id: string
          p_project_id: string
          p_week_start: string
          p_workspace_id: string
        }
        Returns: {
          id: string
          sort_order: number
        }[]
      }
      time_catalog_legacy_tasks: {
        Args: {
          p_batch_at: string
          p_directions: string[]
          p_id: string
          p_include_all: boolean
          p_kind: string
          p_workspace_id: string
        }
        Returns: string[]
      }
      time_catalog_open_project: {
        Args: {
          p_allow_closed: boolean
          p_project_id: string
          p_workspace_id: string
        }
        Returns: undefined
      }
      time_catalog_parent: {
        Args: {
          p_allow_closed?: boolean
          p_moving_id: string
          p_parent_id: string
          p_project_id: string
          p_workspace_id: string
        }
        Returns: undefined
      }
      time_catalog_patch: {
        Args: { p_keys: string[]; p_patch: Json }
        Returns: undefined
      }
      time_catalog_position: {
        Args: {
          p_actor: string
          p_before_id: string
          p_kind: string
          p_moving_id: string
          p_parent_id: string
          p_project_id: string
          p_week_start: string
          p_workspace_id: string
        }
        Returns: number
      }
      time_catalog_subtree: {
        Args: { p_direction_id: string; p_workspace_id: string }
        Returns: {
          depth: number
          id: string
        }[]
      }
      time_catalog_table: { Args: { p_kind: string }; Returns: unknown }
      time_change_goal_bindings: {
        Args: {
          p_action: string
          p_at: string
          p_direction_ids: string[]
          p_goal: Database["public"]["Tables"]["time_weekly_goals"]["Row"]
          p_task_ids: string[]
        }
        Returns: boolean
      }
      time_change_project_team: {
        Args: {
          p_action: string
          p_expected_revision: number
          p_project_id: string
          p_team_id: string
          p_workspace_id: string
        }
        Returns: undefined
      }
      time_check_recurrence_template: {
        Args: {
          p_actor: string
          p_series: Database["public"]["Tables"]["time_recurrence_series"]["Row"]
        }
        Returns: undefined
      }
      time_claim_notification_deliveries: {
        Args: { p_limit?: number; p_now?: string }
        Returns: {
          attempt: number
          auth_user_id: string
          delivery_id: string
          entity_id: string
          expires_at: string
          hide_content: boolean
          locale: string
          notification_id: string
          notification_type: string
          payload: Json
          time_zone: string
        }[]
      }
      time_complete_task: {
        Args: {
          p_expected_revision: number
          p_mode?: string
          p_state_id?: string
          p_task_id: string
          p_workspace_id: string
        }
        Returns: string
      }
      time_confirm_draft: {
        Args: {
          p_draft_id: string
          p_expected_revision: number
          p_op_keys: string[]
          p_preview_hash: string
          p_request_id: string
          p_workspace_id: string
        }
        Returns: Json
      }
      time_create_direction: {
        Args: {
          p_details?: Json
          p_name: string
          p_parent_id?: string
          p_project_id: string
          p_workspace_id: string
        }
        Returns: string
      }
      time_create_label: {
        Args: {
          p_color: string
          p_is_group?: boolean
          p_name: string
          p_parent_label_id?: string
          p_team_id?: string
          p_workspace_id: string
        }
        Returns: string
      }
      time_create_plan: {
        Args: { p_fields: Json; p_request_id: string; p_workspace_id: string }
        Returns: {
          canceled_at: string | null
          closed_by_event_id: string | null
          completed_at: string | null
          created_at: string
          created_by: string | null
          deleted_at: string | null
          duration_minutes: number | null
          estimate_minutes: number | null
          hidden_by_series: boolean
          id: string
          is_exception: boolean
          is_read_only: boolean
          kind: string
          location: string | null
          member_id: string
          notes: string | null
          occurrence_date: string | null
          plan_date: string
          priority_override: number | null
          reminder_schedule_changed_at: string
          revision: number
          series_id: string | null
          sort_order: number
          source: string
          span_days: number
          starts_at: string | null
          task_id: string | null
          team_id: string
          time_mode: string
          time_zone: string
          title: string | null
          updated_at: string
          updated_by: string | null
          visibility: string
          workspace_id: string
        }
        SetofOptions: {
          from: "*"
          to: "time_plans"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      time_create_project: {
        Args: {
          p_details?: Json
          p_name: string
          p_team_id?: string
          p_workspace_id: string
        }
        Returns: string
      }
      time_create_recurrence_task: {
        Args: { p_plan: Database["public"]["Tables"]["time_plans"]["Row"] }
        Returns: string
      }
      time_create_series: {
        Args: { p_fields: Json; p_request_id: string; p_workspace_id: string }
        Returns: {
          anchor_date: string
          created_at: string
          created_by: string
          deleted_at: string | null
          direction_id: string | null
          duration_minutes: number | null
          enabled: boolean
          end_count: number | null
          end_date: string | null
          end_kind: string
          estimate_minutes: number | null
          frequency: string
          id: string
          interval: number
          kind: string
          location: string | null
          materialized_through: string | null
          member_id: string
          month_ordinal: number | null
          monthly_pattern: string | null
          notes: string | null
          preset: string
          priority_override: number | null
          project_id: string | null
          revision: number
          split_from_series_id: string | null
          start_time: string | null
          task_defaults: Json
          task_priority: number
          team_id: string
          time_mode: string
          time_zone: string
          title: string
          updated_at: string
          updated_by: string
          weekdays: number[]
          workspace_id: string
        }
        SetofOptions: {
          from: "*"
          to: "time_recurrence_series"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      time_create_task: {
        Args: {
          p_fields?: Json
          p_request_id: string
          p_team_id: string
          p_title: string
          p_workspace_id: string
        }
        Returns: string
      }
      time_create_team: {
        Args: {
          p_details?: Json
          p_key: string
          p_name: string
          p_workspace_id: string
        }
        Returns: string
      }
      time_create_weekly_goal: {
        Args: {
          p_project_id: string
          p_title: string
          p_week_start: string
          p_workspace_id: string
        }
        Returns: string
      }
      time_create_work_entry: {
        Args: { p_fields: Json; p_request_id: string; p_workspace_id: string }
        Returns: {
          created_at: string
          created_by: string | null
          deleted_at: string | null
          finished_at: string | null
          id: string
          is_unplanned: boolean
          member_id: string
          note: string | null
          origin_draft_id: string | null
          parallel_group_id: string | null
          plan_id: string | null
          plan_snapshot: Json | null
          revision: number
          source: string
          started_at: string
          task_id: string | null
          title: string | null
          updated_at: string
          updated_by: string | null
          workspace_id: string
        }
        SetofOptions: {
          from: "*"
          to: "time_work_sessions"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      time_current_member: { Args: { p_workspace_id: string }; Returns: string }
      time_delete_label: {
        Args: {
          p_expected_revision: number
          p_label_id: string
          p_workspace_id: string
        }
        Returns: undefined
      }
      time_detach_unavailable_label: {
        Args: { p_label_id: string; p_workspace_id: string }
        Returns: undefined
      }
      time_disable_member: {
        Args: {
          p_actor: string
          p_member_id: string
          p_reason: string
          p_workspace_id: string
        }
        Returns: undefined
      }
      time_dispatch_plan_reminders: {
        Args: { p_now?: string }
        Returns: undefined
      }
      time_dispatch_timer_maintenance: {
        Args: { p_now?: string }
        Returns: number
      }
      time_draft_live_grant: {
        Args: {
          p_agent_id: string
          p_grant_id: string
          p_sponsor_id: string
          p_workspace_id: string
        }
        Returns: boolean
      }
      time_draft_operation_scope: {
        Args: {
          p_args: Json
          p_current: Json
          p_draft: Database["public"]["Tables"]["time_drafts"]["Row"]
          p_type: string
        }
        Returns: string
      }
      time_draft_selection: {
        Args: { p_draft_id: string; p_op_keys: string[] }
        Returns: string[]
      }
      time_draft_summary: {
        Args: { p_draft: Database["public"]["Tables"]["time_drafts"]["Row"] }
        Returns: Json
      }
      time_draft_target_snapshot: {
        Args: {
          p_domain: string
          p_id: string
          p_owner: string
          p_workspace_id: string
        }
        Returns: Json
      }
      time_draft_team_visible: {
        Args: {
          p_agent_id: string
          p_grant_id: string
          p_sponsor_id: string
          p_team_id: string
          p_workspace_id: string
        }
        Returns: boolean
      }
      time_draft_work_target_visible: {
        Args: {
          p_draft: Database["public"]["Tables"]["time_drafts"]["Row"]
          p_id: string
          p_type: string
        }
        Returns: boolean
      }
      time_emit_notification: {
        Args: {
          p_class: string
          p_dedupe_key: string
          p_delivery_at?: string
          p_entity_id: string
          p_entity_type: string
          p_expires_at?: string
          p_now?: string
          p_payload: Json
          p_recipient_member_id: string
          p_type: string
        }
        Returns: string
      }
      time_execute_draft_op: {
        Args: {
          p_draft: Database["public"]["Tables"]["time_drafts"]["Row"]
          p_op: Database["public"]["Tables"]["time_draft_ops"]["Row"]
        }
        Returns: Json
      }
      time_expire_drafts: { Args: { p_now?: string }; Returns: number }
      time_family_gate: { Args: never; Returns: boolean }
      time_fill_recurrence: {
        Args: {
          p_from: string
          p_limit?: number
          p_series: Database["public"]["Tables"]["time_recurrence_series"]["Row"]
          p_through: string
        }
        Returns: number
      }
      time_find_project: {
        Args: { p_reference: string; p_workspace_id: string }
        Returns: string
      }
      time_find_task: {
        Args: { p_reference: string; p_workspace_id: string }
        Returns: string
      }
      time_finish_notification_delivery: {
        Args: {
          p_attempt: number
          p_delivery_id: string
          p_now?: string
          p_outcome: string
        }
        Returns: undefined
      }
      time_generate_recurrences: { Args: { p_now?: string }; Returns: number }
      time_get_project_assignments: {
        Args: { p_project_id: string; p_workspace_id: string }
        Returns: {
          lead_member_id: string
          lead_team_id: string
        }[]
      }
      time_get_task_for_update: {
        Args: {
          p_expected_revision: number
          p_in_trash?: boolean
          p_task_id: string
          p_workspace_id: string
        }
        Returns: {
          archived_at: string | null
          assignee_member_id: string | null
          canceled_at: string | null
          color_index: number | null
          completed_at: string | null
          created_at: string
          created_by: string | null
          creator_member_id: string | null
          cycle_id: string | null
          delegate_member_id: string | null
          deleted_at: string | null
          description: string | null
          direction_id: string | null
          due_date: string | null
          estimate: number | null
          id: string
          is_unplanned: boolean
          milestone_id: string | null
          number: number
          origin_draft_id: string | null
          parent_task_id: string | null
          priority: number
          project_id: string | null
          revision: number
          sort_order: number
          source_series_id: string | null
          started_at: string | null
          state_id: string
          team_id: string
          title: string
          unplanned_on: string | null
          updated_at: string
          updated_by: string | null
          workspace_id: string
        }
        SetofOptions: {
          from: "*"
          to: "time_tasks"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      time_goal_continuation_candidate: {
        Args: {
          p_goal: Database["public"]["Tables"]["time_weekly_goals"]["Row"]
        }
        Returns: {
          continuation_goal_id: string
          continuation_revision: number
          kind: string
        }[]
      }
      time_goal_live_tasks: {
        Args: {
          p_goal: Database["public"]["Tables"]["time_weekly_goals"]["Row"]
        }
        Returns: {
          completed: boolean
          task_id: string
          team_id: string
        }[]
      }
      time_goal_work_seconds: {
        Args: {
          p_closed: boolean
          p_from: string
          p_goal_id: string
          p_task_ids: string[]
          p_to: string
          p_workspace_id: string
        }
        Returns: number
      }
      time_has_role: {
        Args: { p_min_role: string; p_workspace_id: string }
        Returns: boolean
      }
      time_has_team_role: {
        Args: { p_role: string; p_team_id: string }
        Returns: boolean
      }
      time_hide_series_plans: {
        Args: {
          p_cut: string
          p_reset: boolean
          p_series: Database["public"]["Tables"]["time_recurrence_series"]["Row"]
          p_today: string
        }
        Returns: undefined
      }
      time_insert_recurrence: {
        Args: {
          p_actor: string
          p_series: Database["public"]["Tables"]["time_recurrence_series"]["Row"]
        }
        Returns: {
          anchor_date: string
          created_at: string
          created_by: string
          deleted_at: string | null
          direction_id: string | null
          duration_minutes: number | null
          enabled: boolean
          end_count: number | null
          end_date: string | null
          end_kind: string
          estimate_minutes: number | null
          frequency: string
          id: string
          interval: number
          kind: string
          location: string | null
          materialized_through: string | null
          member_id: string
          month_ordinal: number | null
          monthly_pattern: string | null
          notes: string | null
          preset: string
          priority_override: number | null
          project_id: string | null
          revision: number
          split_from_series_id: string | null
          start_time: string | null
          task_defaults: Json
          task_priority: number
          team_id: string
          time_mode: string
          time_zone: string
          title: string
          updated_at: string
          updated_by: string
          weekdays: number[]
          workspace_id: string
        }
        SetofOptions: {
          from: "*"
          to: "time_recurrence_series"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      time_interval_slices: {
        Args: {
          p_filter?: Json
          p_from: string
          p_member_ids: string[]
          p_to: string
        }
        Returns: {
          day: string
          direction_id_snapshot: string
          direction_name_snapshot: string
          duration_seconds: number
          end_at: string
          interval_id: string
          is_edited: boolean
          is_parallel: boolean
          is_running: boolean
          is_time_approximate: boolean
          is_unplanned: boolean
          member_id: string
          needs_review: boolean
          note: string
          plan_id: string
          project_id_snapshot: string
          project_name_snapshot: string
          revision: number
          session_id: string
          session_revision: number
          source: string
          start_at: string
          task_id: string
          task_id_snapshot: string
          task_identifier_snapshot: string
          task_title_snapshot: string
          team_id_snapshot: string
          team_name_snapshot: string
          title: string
          tz: string
        }[]
      }
      time_is_human_actor: { Args: never; Returns: boolean }
      time_is_member: { Args: { p_workspace_id: string }; Returns: boolean }
      time_is_team_member: { Args: { p_team_id: string }; Returns: boolean }
      time_kept_trash_moves: {
        Args: {
          p_group_id: string
          p_id: string
          p_kind: string
          p_workspace_id: string
        }
        Returns: {
          actor_kind: string
          actor_member_id: string | null
          agent_session_id: string | null
          changes: Json
          confirmed_by_member_id: string | null
          context: Json
          draft_id: string | null
          entity_id: string
          entity_type: string
          event_type: string
          group_id: string
          group_kind: string
          id: string
          is_undo: boolean
          occurred_at: string
          quiet: boolean
          redacted_at: string | null
          revision_after: number | null
          seq: number
          system_reason: string | null
          team_id: string | null
          undo_of_id: string | null
          via: string
          workspace_id: string
        }[]
        SetofOptions: {
          from: "*"
          to: "time_activity"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      time_label_for_update: {
        Args: {
          p_expected_revision: number
          p_label_id: string
          p_workspace_id: string
        }
        Returns: {
          archived_at: string | null
          color: string
          created_at: string
          created_by: string | null
          id: string
          is_group: boolean
          name: string
          parent_label_id: string | null
          revision: number
          team_id: string | null
          updated_at: string
          updated_by: string | null
          workspace_id: string
        }
        SetofOptions: {
          from: "*"
          to: "time_labels"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      time_legacy_catalog_seed: {
        Args: never
        Returns: Record<string, unknown>
      }
      time_list_addable_people: {
        Args: { p_workspace_id: string }
        Returns: {
          auth_user_id: string
          email: string
        }[]
      }
      time_list_members: {
        Args: { p_workspace_id: string }
        Returns: {
          avatar_url: string
          display_name: string
          email: string
          handle: string
          id: string
          kind: string
          role: string
          status: string
        }[]
      }
      time_list_trash: {
        Args: { p_workspace_id: string }
        Returns: {
          actor_id: string
          actor_kind: string
          actor_name: string
          blocker_kind: string
          blocker_title: string
          bundle_id: string
          bundle_kind: string
          can_purge: boolean
          can_restore: boolean
          confirmed_by_name: string
          deleted_at: string
          direction_title: string
          group_id: string
          id: string
          identifier: string
          kept_count: number
          kind: string
          parent_title: string
          project_title: string
          purge_count: number
          revision: number
          team_id: string
          title: string
        }[]
      }
      time_lock_actor: {
        Args: { p_min_role: string; p_workspace_id: string }
        Returns: string
      }
      time_lock_task_relations: {
        Args: { p_workspace_id: string }
        Returns: undefined
      }
      time_materialize_plan_task: {
        Args: {
          p_expected_revision: number
          p_plan_id: string
          p_workspace_id: string
        }
        Returns: {
          canceled_at: string | null
          closed_by_event_id: string | null
          completed_at: string | null
          created_at: string
          created_by: string | null
          deleted_at: string | null
          duration_minutes: number | null
          estimate_minutes: number | null
          hidden_by_series: boolean
          id: string
          is_exception: boolean
          is_read_only: boolean
          kind: string
          location: string | null
          member_id: string
          notes: string | null
          occurrence_date: string | null
          plan_date: string
          priority_override: number | null
          reminder_schedule_changed_at: string
          revision: number
          series_id: string | null
          sort_order: number
          source: string
          span_days: number
          starts_at: string | null
          task_id: string | null
          team_id: string
          time_mode: string
          time_zone: string
          title: string | null
          updated_at: string
          updated_by: string | null
          visibility: string
          workspace_id: string
        }
        SetofOptions: {
          from: "*"
          to: "time_plans"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      time_mcp_consent_teams: {
        Args: never
        Returns: {
          team_id: string
          team_name: string
          workspace_name: string
        }[]
      }
      time_mcp_issue_grant: {
        Args: {
          p_access_hash: string
          p_code_id?: string
          p_refresh_hash: string
          p_rotated_from?: string
        }
        Returns: {
          grant_id: string
          scope: string
        }[]
      }
      time_mcp_resolve_grant: {
        Args: {
          p_auth_user_id: string
          p_client_id: string
          p_grant_id: string
        }
        Returns: {
          agent_member_id: string
          scopes: string[]
          sponsor_member_id: string
          team_id: string
          workspace_id: string
        }[]
      }
      time_mcp_revoke_grant_chain: {
        Args: { p_grant_id: string }
        Returns: undefined
      }
      time_merge_recurrence: {
        Args: {
          p_before: Database["public"]["Tables"]["time_recurrence_series"]["Row"]
          p_fields: Json
        }
        Returns: {
          anchor_date: string
          created_at: string
          created_by: string
          deleted_at: string | null
          direction_id: string | null
          duration_minutes: number | null
          enabled: boolean
          end_count: number | null
          end_date: string | null
          end_kind: string
          estimate_minutes: number | null
          frequency: string
          id: string
          interval: number
          kind: string
          location: string | null
          materialized_through: string | null
          member_id: string
          month_ordinal: number | null
          monthly_pattern: string | null
          notes: string | null
          preset: string
          priority_override: number | null
          project_id: string | null
          revision: number
          split_from_series_id: string | null
          start_time: string | null
          task_defaults: Json
          task_priority: number
          team_id: string
          time_mode: string
          time_zone: string
          title: string
          updated_at: string
          updated_by: string
          weekdays: number[]
          workspace_id: string
        }
        SetofOptions: {
          from: "*"
          to: "time_recurrence_series"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      time_move_direction: {
        Args: {
          p_before_id?: string
          p_direction_id: string
          p_expected_revision: number
          p_parent_id?: string
          p_project_id: string
          p_workspace_id: string
        }
        Returns: undefined
      }
      time_new_identity: {
        Args: { p_auth_user_id: string; p_member_id: string }
        Returns: {
          display_name: string
          handle: string
        }[]
      }
      time_notification_plan_visible: {
        Args: {
          p_member_id: string
          p_plan: Database["public"]["Tables"]["time_plans"]["Row"]
        }
        Returns: boolean
      }
      time_notification_push_enabled: {
        Args: {
          p_notice: Database["public"]["Tables"]["time_notifications"]["Row"]
        }
        Returns: boolean
      }
      time_notification_recipient_active: {
        Args: { p_member_id: string; p_workspace_id: string }
        Returns: boolean
      }
      time_notification_subject_visible: {
        Args: {
          p_entity_id: string
          p_entity_type: string
          p_member_id: string
          p_workspace_id: string
        }
        Returns: boolean
      }
      time_overlap_seconds: {
        Args: {
          p_filter?: Json
          p_from: string
          p_member_ids: string[]
          p_to: string
        }
        Returns: number
      }
      time_plan_append_order: {
        Args: { p_member_id: string; p_plan_date: string }
        Returns: number
      }
      time_plan_task: {
        Args: { p_task_id: string; p_workspace_id: string }
        Returns: {
          archived_at: string | null
          assignee_member_id: string | null
          canceled_at: string | null
          color_index: number | null
          completed_at: string | null
          created_at: string
          created_by: string | null
          creator_member_id: string | null
          cycle_id: string | null
          delegate_member_id: string | null
          deleted_at: string | null
          description: string | null
          direction_id: string | null
          due_date: string | null
          estimate: number | null
          id: string
          is_unplanned: boolean
          milestone_id: string | null
          number: number
          origin_draft_id: string | null
          parent_task_id: string | null
          priority: number
          project_id: string | null
          revision: number
          sort_order: number
          source_series_id: string | null
          started_at: string | null
          state_id: string
          team_id: string
          title: string
          unplanned_on: string | null
          updated_at: string
          updated_by: string | null
          workspace_id: string
        }
        SetofOptions: {
          from: "*"
          to: "time_tasks"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      time_plan_task_estimate: {
        Args: { p_task: Database["public"]["Tables"]["time_tasks"]["Row"] }
        Returns: number
      }
      time_planner_member_zone: {
        Args: { p_member_id: string; p_workspace_id: string }
        Returns: string
      }
      time_preview_catalog_trash: {
        Args: {
          p_expected_revision: number
          p_id: string
          p_kind: string
          p_workspace_id: string
        }
        Returns: Json
      }
      time_preview_draft: {
        Args: {
          p_draft_id: string
          p_op_keys?: string[]
          p_workspace_id: string
        }
        Returns: Json
      }
      time_preview_goal_carry: {
        Args: { p_goal_id: string; p_workspace_id: string }
        Returns: {
          continuation_goal_id: string
          continuation_revision: number
          kind: string
          next_week_start: string
          revision: number
        }[]
      }
      time_preview_series_action: {
        Args: {
          p_occurrence_date: string
          p_reset_exceptions?: boolean
          p_series_id: string
          p_workspace_id: string
        }
        Returns: Json
      }
      time_preview_work_overlap: {
        Args: {
          p_end_at: string
          p_exclude_interval?: string
          p_start_at: string
          p_workspace_id: string
        }
        Returns: Json
      }
      time_project_lead_is_eligible: {
        Args: {
          p_member_id: string
          p_project_id: string
          p_workspace_id: string
        }
        Returns: boolean
      }
      time_project_team_is_visible: {
        Args: { p_team_id: string }
        Returns: boolean
      }
      time_purge_catalog_item: {
        Args: {
          p_expected_revision: number
          p_id: string
          p_kind: string
          p_workspace_id: string
        }
        Returns: undefined
      }
      time_purge_task: {
        Args: {
          p_expected_revision: number
          p_task_id: string
          p_workspace_id: string
        }
        Returns: undefined
      }
      time_purge_trash_item: {
        Args: {
          p_confirm_count: number
          p_expected_revision: number
          p_id: string
          p_kind: string
          p_workspace_id: string
        }
        Returns: undefined
      }
      time_queue_notification_delivery: {
        Args: {
          p_due: string
          p_notice: Database["public"]["Tables"]["time_notifications"]["Row"]
        }
        Returns: undefined
      }
      time_read_goal_periods: {
        Args: {
          p_goal_id?: string
          p_task_id?: string
          p_week_start?: string
          p_workspace_id: string
        }
        Returns: {
          captured_at: string
          completed_task_ids: string[]
          goal_id: string
          status: string
          task_ids: string[]
          work_seconds: number
        }[]
      }
      time_read_timer: { Args: { p_workspace_id: string }; Returns: Json }
      time_record_catalog_migration: {
        Args: {
          p_rows_migrated: number
          p_team_id: string
          p_workspace_id: string
        }
        Returns: string
      }
      time_record_task_link_change: {
        Args: {
          p_actor: string
          p_add: Json
          p_counterparty?: string
          p_field: string
          p_remove: Json
          p_task: Database["public"]["Tables"]["time_tasks"]["Row"]
        }
        Returns: undefined
      }
      time_recurrence_dates: {
        Args: {
          p_from: string
          p_series: Database["public"]["Tables"]["time_recurrence_series"]["Row"]
          p_through: string
        }
        Returns: string[]
      }
      time_reject_draft: {
        Args: {
          p_draft_id: string
          p_expected_revision: number
          p_note?: string
          p_workspace_id: string
        }
        Returns: {
          agent_member_id: string
          apply_group_id: string | null
          attention: string
          client_token: string | null
          confirm_preview_hash: string | null
          confirm_request_id: string | null
          created_at: string
          decided_at: string | null
          decided_by_member_id: string | null
          decision_note: string | null
          expires_at: string
          grant_id: string | null
          id: string
          ops_applied: number
          ops_skipped: number
          ops_total: number
          payload_hash: string
          rationale: string | null
          revision: number
          sponsor_member_id: string
          status: string
          status_reason: string | null
          supersedes_draft_id: string | null
          title: string
          workspace_id: string
        }
        SetofOptions: {
          from: "*"
          to: "time_drafts"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      time_relation_task: {
        Args: { p_task_id: string; p_workspace_id: string }
        Returns: {
          archived_at: string | null
          assignee_member_id: string | null
          canceled_at: string | null
          color_index: number | null
          completed_at: string | null
          created_at: string
          created_by: string | null
          creator_member_id: string | null
          cycle_id: string | null
          delegate_member_id: string | null
          deleted_at: string | null
          description: string | null
          direction_id: string | null
          due_date: string | null
          estimate: number | null
          id: string
          is_unplanned: boolean
          milestone_id: string | null
          number: number
          origin_draft_id: string | null
          parent_task_id: string | null
          priority: number
          project_id: string | null
          revision: number
          sort_order: number
          source_series_id: string | null
          started_at: string | null
          state_id: string
          team_id: string
          title: string
          unplanned_on: string | null
          updated_at: string
          updated_by: string | null
          workspace_id: string
        }
        SetofOptions: {
          from: "*"
          to: "time_tasks"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      time_remove_task_relation: {
        Args: {
          p_expected_revision: number
          p_relation_id: string
          p_task_id: string
          p_workspace_id: string
        }
        Returns: undefined
      }
      time_reorder_plans: {
        Args: {
          p_items: Json
          p_member_id: string
          p_plan_date: string
          p_workspace_id: string
        }
        Returns: {
          canceled_at: string | null
          closed_by_event_id: string | null
          completed_at: string | null
          created_at: string
          created_by: string | null
          deleted_at: string | null
          duration_minutes: number | null
          estimate_minutes: number | null
          hidden_by_series: boolean
          id: string
          is_exception: boolean
          is_read_only: boolean
          kind: string
          location: string | null
          member_id: string
          notes: string | null
          occurrence_date: string | null
          plan_date: string
          priority_override: number | null
          reminder_schedule_changed_at: string
          revision: number
          series_id: string | null
          sort_order: number
          source: string
          span_days: number
          starts_at: string | null
          task_id: string | null
          team_id: string
          time_mode: string
          time_zone: string
          title: string | null
          updated_at: string
          updated_by: string | null
          visibility: string
          workspace_id: string
        }[]
        SetofOptions: {
          from: "*"
          to: "time_plans"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      time_reorder_project: {
        Args: {
          p_before_id?: string
          p_expected_revision: number
          p_project_id: string
          p_workspace_id: string
        }
        Returns: undefined
      }
      time_reorder_task_batch: {
        Args: {
          p_actor: string
          p_batch_id: string
          p_items: Json
          p_scope: Json
          p_workspace_id: string
        }
        Returns: Json
      }
      time_reorder_weekly_goal: {
        Args: {
          p_before_id?: string
          p_expected_revision: number
          p_goal_id: string
          p_workspace_id: string
        }
        Returns: undefined
      }
      time_report: {
        Args: {
          p_filter?: Json
          p_from: string
          p_group_by?: string
          p_member_ids: string[]
          p_to: string
        }
        Returns: Json
      }
      time_require_draft_agent: {
        Args: { p_workspace_id: string }
        Returns: {
          agent_member_id: string
          consented_team_id: string | null
          created_at: string
          grant_id: string
          registered_by_member_id: string
          revoke_reason: string | null
          revoked_at: string | null
          revoked_by_member_id: string | null
          scopes: string[]
          sponsor_member_id: string
          workspace_id: string
        }
        SetofOptions: {
          from: "*"
          to: "time_agent_grants"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      time_require_label_scope: {
        Args: { p_team_id: string; p_workspace_id: string }
        Returns: undefined
      }
      time_require_plan_editor: {
        Args: {
          p_actor: string
          p_member_id: string
          p_team_id: string
          p_workspace_id: string
        }
        Returns: undefined
      }
      time_require_task_team: {
        Args: { p_team_id: string; p_workspace_id: string }
        Returns: undefined
      }
      time_require_work_bounds: {
        Args: { p_end: string; p_start: string }
        Returns: undefined
      }
      time_resolve_draft_args: {
        Args: { p_op: Database["public"]["Tables"]["time_draft_ops"]["Row"] }
        Returns: Json
      }
      time_resolve_plan_schedule: {
        Args: {
          p_patch: Json
          p_plan: Database["public"]["Tables"]["time_plans"]["Row"]
          p_task_estimate: number
        }
        Returns: {
          canceled_at: string | null
          closed_by_event_id: string | null
          completed_at: string | null
          created_at: string
          created_by: string | null
          deleted_at: string | null
          duration_minutes: number | null
          estimate_minutes: number | null
          hidden_by_series: boolean
          id: string
          is_exception: boolean
          is_read_only: boolean
          kind: string
          location: string | null
          member_id: string
          notes: string | null
          occurrence_date: string | null
          plan_date: string
          priority_override: number | null
          reminder_schedule_changed_at: string
          revision: number
          series_id: string | null
          sort_order: number
          source: string
          span_days: number
          starts_at: string | null
          task_id: string | null
          team_id: string
          time_mode: string
          time_zone: string
          title: string | null
          updated_at: string
          updated_by: string | null
          visibility: string
          workspace_id: string
        }
        SetofOptions: {
          from: "*"
          to: "time_plans"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      time_restore_catalog_item: {
        Args: {
          p_expected_revision: number
          p_id: string
          p_kind: string
          p_workspace_id: string
        }
        Returns: undefined
      }
      time_restore_task: {
        Args: {
          p_expected_revision: number
          p_task_id: string
          p_workspace_id: string
        }
        Returns: undefined
      }
      time_restore_trash_item: {
        Args: {
          p_expected_revision: number
          p_id: string
          p_kind: string
          p_mode: string
          p_workspace_id: string
        }
        Returns: undefined
      }
      time_resume_series_plans: {
        Args: {
          p_series: Database["public"]["Tables"]["time_recurrence_series"]["Row"]
          p_today: string
        }
        Returns: undefined
      }
      time_save_notification_preferences: {
        Args: { p_patch: Json; p_workspace_id: string }
        Returns: undefined
      }
      time_save_planner_preferences: {
        Args: { p_patch: Json; p_workspace_id: string }
        Returns: {
          created_at: string
          created_by: string
          default_slot_minutes: number
          goal_minutes: number
          goals_grouping: string
          member_id: string
          morning_digest_enabled: boolean
          morning_digest_time: string
          planner_agenda: string
          planner_sort: string
          reminder_offsets_minutes: number[]
          reminders_enabled: boolean
          reminders_updated_at: string
          revision: number
          today_goals_collapsed: boolean
          updated_at: string
          updated_by: string
          work_weekdays: number[]
          workspace_id: string
        }
        SetofOptions: {
          from: "*"
          to: "time_planner_preferences"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      time_save_workflow_state: {
        Args: { p_state: Json; p_team_id: string; p_workspace_id: string }
        Returns: string
      }
      time_seed_workflow_states: {
        Args: { p_team_id: string }
        Returns: undefined
      }
      time_select_work_plan: {
        Args: {
          p_actor: string
          p_plan_id: string
          p_task_id: string
          p_workspace_id: string
        }
        Returns: {
          canceled_at: string | null
          closed_by_event_id: string | null
          completed_at: string | null
          created_at: string
          created_by: string | null
          deleted_at: string | null
          duration_minutes: number | null
          estimate_minutes: number | null
          hidden_by_series: boolean
          id: string
          is_exception: boolean
          is_read_only: boolean
          kind: string
          location: string | null
          member_id: string
          notes: string | null
          occurrence_date: string | null
          plan_date: string
          priority_override: number | null
          reminder_schedule_changed_at: string
          revision: number
          series_id: string | null
          sort_order: number
          source: string
          span_days: number
          starts_at: string | null
          task_id: string | null
          team_id: string
          time_mode: string
          time_zone: string
          title: string | null
          updated_at: string
          updated_by: string | null
          visibility: string
          workspace_id: string
        }
        SetofOptions: {
          from: "*"
          to: "time_plans"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      time_send_test_notification: {
        Args: { p_workspace_id: string }
        Returns: string
      }
      time_series_for_update: {
        Args: {
          p_actor: string
          p_expected_revision: number
          p_series_id: string
          p_workspace_id: string
        }
        Returns: {
          anchor_date: string
          created_at: string
          created_by: string
          deleted_at: string | null
          direction_id: string | null
          duration_minutes: number | null
          enabled: boolean
          end_count: number | null
          end_date: string | null
          end_kind: string
          estimate_minutes: number | null
          frequency: string
          id: string
          interval: number
          kind: string
          location: string | null
          materialized_through: string | null
          member_id: string
          month_ordinal: number | null
          monthly_pattern: string | null
          notes: string | null
          preset: string
          priority_override: number | null
          project_id: string | null
          revision: number
          split_from_series_id: string | null
          start_time: string | null
          task_defaults: Json
          task_priority: number
          team_id: string
          time_mode: string
          time_zone: string
          title: string
          updated_at: string
          updated_by: string
          weekdays: number[]
          workspace_id: string
        }
        SetofOptions: {
          from: "*"
          to: "time_recurrence_series"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      time_set_catalog_trash: {
        Args: {
          p_expected_revision: number
          p_id: string
          p_kind: string
          p_restore: boolean
          p_workspace_id: string
        }
        Returns: undefined
      }
      time_set_member_active: {
        Args: { p_active: boolean; p_member_id: string; p_workspace_id: string }
        Returns: undefined
      }
      time_set_member_role: {
        Args: { p_member_id: string; p_role: string; p_workspace_id: string }
        Returns: undefined
      }
      time_set_project_lead: {
        Args: {
          p_expected_revision: number
          p_lead_member_id: string
          p_project_id: string
          p_workspace_id: string
        }
        Returns: undefined
      }
      time_set_task_label: {
        Args: {
          p_assigned: boolean
          p_expected_revision: number
          p_label_id: string
          p_task_id: string
          p_workspace_id: string
        }
        Returns: undefined
      }
      time_set_task_trash: {
        Args: {
          p_expected_revision: number
          p_keep_children: boolean
          p_restore: boolean
          p_task_id: string
          p_workspace_id: string
        }
        Returns: undefined
      }
      time_set_team_membership: {
        Args: {
          p_member_id: string
          p_team_id: string
          p_team_role: string
          p_workspace_id: string
        }
        Returns: undefined
      }
      time_share_project_team: {
        Args: { p_member_id: string; p_project_id: string }
        Returns: boolean
      }
      time_split_long_timer_intervals: {
        Args: {
          p_now: string
          p_timer: Database["public"]["Tables"]["time_timer_state"]["Row"]
          p_zone: string
        }
        Returns: undefined
      }
      time_task_activity_group: {
        Args: { p_task_id: string }
        Returns: {
          group_id: string
          group_kind: string
          undo_of_id: string
        }[]
      }
      time_task_append_order: {
        Args: {
          p_direction_id: string
          p_parent_task_id: string
          p_project_id: string
          p_team_id: string
          p_workspace_id: string
        }
        Returns: number
      }
      time_task_batch_active: {
        Args: { p_workspace_id: string }
        Returns: {
          actor_member_id: string
          created_at: string
          id: string
          phase: string
          reorder_scope: Json | null
          sibling_ids: string[] | null
          undo_group_id: string | null
          workspace_id: string
        }
        SetofOptions: {
          from: "*"
          to: "time_task_batches"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      time_task_batch_capture: {
        Args: { p_batch_id: string; p_task_ids: string[] }
        Returns: undefined
      }
      time_task_batch_family_ids: {
        Args: { p_root_id: string; p_workspace_id: string }
        Returns: string[]
      }
      time_task_batch_label_ids: {
        Args: { p_task_id: string }
        Returns: string[]
      }
      time_task_batch_sibling_ids: {
        Args: { p_scope: Json; p_workspace_id: string }
        Returns: string[]
      }
      time_task_batch_undo_event: {
        Args: { p_kind: string; p_task_id: string }
        Returns: string
      }
      time_task_batch_undo_fields: {
        Args: { p_task_id: string }
        Returns: Json
      }
      time_task_default_state: {
        Args: { p_team_id: string; p_type: string; p_workspace_id: string }
        Returns: string
      }
      time_task_descendants: {
        Args: { p_task_id: string; p_workspace_id: string }
        Returns: {
          depth: number
          id: string
        }[]
      }
      time_task_fact: {
        Args: { p_include_subtasks?: boolean; p_task_ids: string[] }
        Returns: {
          own_seconds: number
          task_id: string
          work_seconds: number
        }[]
      }
      time_task_member_is_eligible: {
        Args: {
          p_kind: string
          p_member_id: string
          p_team_id: string
          p_workspace_id: string
        }
        Returns: boolean
      }
      time_task_original: {
        Args: { p_task_id: string; p_workspace_id: string }
        Returns: string
      }
      time_task_parent: {
        Args: { p_parent_task_id: string; p_workspace_id: string }
        Returns: {
          archived_at: string | null
          assignee_member_id: string | null
          canceled_at: string | null
          color_index: number | null
          completed_at: string | null
          created_at: string
          created_by: string | null
          creator_member_id: string | null
          cycle_id: string | null
          delegate_member_id: string | null
          deleted_at: string | null
          description: string | null
          direction_id: string | null
          due_date: string | null
          estimate: number | null
          id: string
          is_unplanned: boolean
          milestone_id: string | null
          number: number
          origin_draft_id: string | null
          parent_task_id: string | null
          priority: number
          project_id: string | null
          revision: number
          sort_order: number
          source_series_id: string | null
          started_at: string | null
          state_id: string
          team_id: string
          title: string
          unplanned_on: string | null
          updated_at: string
          updated_by: string | null
          workspace_id: string
        }
        SetofOptions: {
          from: "*"
          to: "time_tasks"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      time_task_system_change: {
        Args: { p_after: Json; p_before: Json }
        Returns: boolean
      }
      time_timer_add_session: {
        Args: {
          p_action: Json
          p_started: string
          p_timer: Database["public"]["Tables"]["time_timer_state"]["Row"]
          p_tz: string
        }
        Returns: {
          created_at: string
          created_by: string | null
          deleted_at: string | null
          finished_at: string | null
          id: string
          is_unplanned: boolean
          member_id: string
          note: string | null
          origin_draft_id: string | null
          parallel_group_id: string | null
          plan_id: string | null
          plan_snapshot: Json | null
          revision: number
          source: string
          started_at: string
          task_id: string | null
          title: string | null
          updated_at: string
          updated_by: string | null
          workspace_id: string
        }
        SetofOptions: {
          from: "*"
          to: "time_work_sessions"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      time_timer_close_sessions: {
        Args: {
          p_actor: string
          p_at: string
          p_finish: boolean
          p_reason: string
          p_session_id: string
          p_timer: Database["public"]["Tables"]["time_timer_state"]["Row"]
        }
        Returns: undefined
      }
      time_timer_log: {
        Args: {
          p_at: string
          p_device: string
          p_kind: string
          p_session_id: string
          p_timer: Database["public"]["Tables"]["time_timer_state"]["Row"]
        }
        Returns: undefined
      }
      time_timer_open_intervals: {
        Args: {
          p_actor: string
          p_at: string
          p_group: string
          p_member: string
          p_tz: string
        }
        Returns: undefined
      }
      time_timer_resolve_notices: {
        Args: {
          p_at: string
          p_timer: Database["public"]["Tables"]["time_timer_state"]["Row"]
        }
        Returns: undefined
      }
      time_timer_snapshot: {
        Args: { p_actor: string; p_workspace_id: string }
        Returns: Json
      }
      time_touch_live_update: {
        Args: { p_feature: string; p_scope_id: string; p_workspace_id: string }
        Returns: undefined
      }
      time_transfer_series_plans: {
        Args: {
          p_next: Database["public"]["Tables"]["time_recurrence_series"]["Row"]
          p_old: Database["public"]["Tables"]["time_recurrence_series"]["Row"]
          p_reset: boolean
          p_today: string
        }
        Returns: undefined
      }
      time_trash_catalog_item: {
        Args: {
          p_expected_revision: number
          p_id: string
          p_kind: string
          p_workspace_id: string
        }
        Returns: undefined
      }
      time_trash_catalog_with_options: {
        Args: {
          p_expected_revision: number
          p_id: string
          p_keep_tasks: boolean
          p_kind: string
          p_workspace_id: string
        }
        Returns: undefined
      }
      time_trash_scope: {
        Args: {
          p_deleted_at: string
          p_id: string
          p_include_all: boolean
          p_kind: string
          p_workspace_id: string
        }
        Returns: {
          depth: number
          id: string
          kind: string
        }[]
      }
      time_trash_task: {
        Args: {
          p_expected_revision: number
          p_keep_children?: boolean
          p_task_id: string
          p_workspace_id: string
        }
        Returns: undefined
      }
      time_undo_task_batch: {
        Args: { p_group_id: string; p_workspace_id: string }
        Returns: undefined
      }
      time_undo_task_completion: {
        Args: { p_completion_id: string; p_workspace_id: string }
        Returns: undefined
      }
      time_union_seconds: {
        Args: {
          p_filter?: Json
          p_from: string
          p_member_ids: string[]
          p_to: string
        }
        Returns: number
      }
      time_update_direction: {
        Args: {
          p_direction_id: string
          p_expected_revision: number
          p_patch: Json
          p_workspace_id: string
        }
        Returns: undefined
      }
      time_update_label: {
        Args: {
          p_expected_revision: number
          p_label_id: string
          p_patch: Json
          p_workspace_id: string
        }
        Returns: undefined
      }
      time_update_preferences: {
        Args: { p_patch: Json; p_workspace_id: string }
        Returns: undefined
      }
      time_update_profile: {
        Args: { p_member_id: string; p_patch: Json; p_workspace_id: string }
        Returns: undefined
      }
      time_update_project: {
        Args: {
          p_expected_revision: number
          p_patch: Json
          p_project_id: string
          p_workspace_id: string
        }
        Returns: undefined
      }
      time_update_project_strategy: {
        Args: {
          p_expected_revision: number
          p_patch: Json
          p_project_id: string
          p_workspace_id: string
        }
        Returns: undefined
      }
      time_update_strategy_settings: {
        Args: {
          p_expected_revision: number
          p_patch: Json
          p_workspace_id: string
        }
        Returns: undefined
      }
      time_update_task: {
        Args: {
          p_expected_revision: number
          p_patch: Json
          p_task_id: string
          p_workspace_id: string
        }
        Returns: undefined
      }
      time_update_team: {
        Args: { p_patch: Json; p_team_id: string; p_workspace_id: string }
        Returns: undefined
      }
      time_update_weekly_goal: {
        Args: {
          p_expected_revision: number
          p_goal_id: string
          p_patch: Json
          p_workspace_id: string
        }
        Returns: undefined
      }
      time_update_workspace: {
        Args: {
          p_expected_revision?: number
          p_patch: Json
          p_workspace_id: string
        }
        Returns: undefined
      }
      time_validate_draft_args: {
        Args: { p_args: Json; p_type: string }
        Returns: undefined
      }
      time_validate_plan_fields: {
        Args: { p_fields: Json; p_type: string }
        Returns: undefined
      }
      time_validate_project_reminder: {
        Args: { p_has_options: boolean; p_rule: Json }
        Returns: undefined
      }
      time_validate_strategy_patch: {
        Args: { p_keys: string[]; p_patch: Json }
        Returns: undefined
      }
      time_validate_task_batch: {
        Args: { p_action: Json; p_items: Json }
        Returns: undefined
      }
      time_validate_task_patch: {
        Args: { p_creating: boolean; p_patch: Json }
        Returns: undefined
      }
      time_work_interval_snapshot: {
        Args: {
          p_interval: Database["public"]["Tables"]["time_work_intervals"]["Row"]
          p_session: Database["public"]["Tables"]["time_work_sessions"]["Row"]
        }
        Returns: {
          closed_reason: string | null
          created_at: string
          created_by: string | null
          deleted_at: string | null
          direction_id_snapshot: string | null
          direction_name_snapshot: string | null
          end_at: string | null
          hidden_by_session: boolean
          id: string
          is_edited: boolean
          is_time_approximate: boolean
          member_id: string
          needs_review: boolean
          parallel_group_id: string | null
          project_id_snapshot: string | null
          project_name_snapshot: string | null
          revision: number
          session_id: string
          source: string
          start_at: string
          task_id_snapshot: string | null
          task_identifier_snapshot: string | null
          task_title_snapshot: string | null
          team_id_snapshot: string | null
          team_name_snapshot: string | null
          tz: string
          updated_at: string
          updated_by: string | null
          workspace_id: string
        }
        SetofOptions: {
          from: "*"
          to: "time_work_intervals"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      time_work_mark_unplanned: {
        Args: {
          p_actor: string
          p_session: Database["public"]["Tables"]["time_work_sessions"]["Row"]
          p_zone: string
        }
        Returns: undefined
      }
      time_work_ranges: {
        Args: {
          p_filter: Json
          p_from: string
          p_member_ids: string[]
          p_to: string
        }
        Returns: {
          direction_id_snapshot: string
          direction_name_snapshot: string
          end_at: string
          interval_id: string
          is_edited: boolean
          is_parallel: boolean
          is_running: boolean
          is_time_approximate: boolean
          is_unplanned: boolean
          member_id: string
          needs_review: boolean
          note: string
          plan_id: string
          project_id_snapshot: string
          project_name_snapshot: string
          revision: number
          session_id: string
          session_revision: number
          source: string
          start_at: string
          task_id: string
          task_id_snapshot: string
          task_identifier_snapshot: string
          task_title_snapshot: string
          team_id_snapshot: string
          team_name_snapshot: string
          title: string
          tz: string
          workspace_id: string
        }[]
      }
      time_work_seconds: { Args: { p_work: unknown }; Returns: number }
      undo_dose_intake: {
        Args: { p_dose_event_id: string }
        Returns: undefined
      }
      update_dose_event_resolution_details: {
        Args: {
          p_amount_taken?: number
          p_dose_event_id: string
          p_note?: string
          p_taken_at?: string
        }
        Returns: undefined
      }
      update_regimen_inventory: {
        Args: {
          p_amount: number
          p_note?: string
          p_regimen_id: string
          p_type: string
        }
        Returns: undefined
      }
    }
    Enums: {
      checkup_category:
        | "lab"
        | "imaging"
        | "visit"
        | "vaccination"
        | "dental"
        | "other"
      checkup_item_status: "active" | "paused" | "completed" | "archived"
      med_dose_event_status:
        | "scheduled"
        | "sent"
        | "taken"
        | "skipped"
        | "snoozed"
        | "missed"
        | "cancelled"
      med_intake_advice_type:
        | "before_meal"
        | "with_meal"
        | "after_meal"
        | "before_bed"
        | "morning_fasting"
        | "custom"
        | "none"
      med_inventory_transaction_type:
        | "decrement"
        | "refill"
        | "set_absolute"
        | "correction"
      medication_status: "active" | "paused" | "completed" | "archived"
      medication_unit:
        | "pill"
        | "ml"
        | "drops"
        | "inhalation"
        | "patch"
        | "other"
        | "iu"
        | "ampoule"
        | "capsule"
        | "application"
        | "gram"
        | "injection"
        | "milligram"
        | "spray"
        | "portion"
        | "tablespoon"
        | "teaspoon"
        | "unit"
        | "suppository"
      money_assignment_method: "import" | "rule" | "llm" | "manual"
      money_category_kind: "canonical" | "custom"
      money_line_status: "final" | "returned" | "cancelled"
      money_rule_kind:
        | "direct"
        | "mcc_map"
        | "llm_categorization"
        | "fallback_uncategorized"
      money_transaction_status: "posted" | "pending" | "cancelled"
      money_transaction_type:
        | "expense"
        | "income"
        | "transfer"
        | "refund"
        | "fee"
        | "adjustment"
      record_status:
        | "draft"
        | "ocr_processing"
        | "ocr_failed"
        | "ocr_review"
        | "structuring"
        | "structure_review"
        | "processing"
        | "active"
        | "removed"
      record_type:
        | "lab"
        | "visit"
        | "imaging"
        | "prescription"
        | "vaccination"
        | "vet"
        | "other"
        | "procedure"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      checkup_category: [
        "lab",
        "imaging",
        "visit",
        "vaccination",
        "dental",
        "other",
      ],
      checkup_item_status: ["active", "paused", "completed", "archived"],
      med_dose_event_status: [
        "scheduled",
        "sent",
        "taken",
        "skipped",
        "snoozed",
        "missed",
        "cancelled",
      ],
      med_intake_advice_type: [
        "before_meal",
        "with_meal",
        "after_meal",
        "before_bed",
        "morning_fasting",
        "custom",
        "none",
      ],
      med_inventory_transaction_type: [
        "decrement",
        "refill",
        "set_absolute",
        "correction",
      ],
      medication_status: ["active", "paused", "completed", "archived"],
      medication_unit: [
        "pill",
        "ml",
        "drops",
        "inhalation",
        "patch",
        "other",
        "iu",
        "ampoule",
        "capsule",
        "application",
        "gram",
        "injection",
        "milligram",
        "spray",
        "portion",
        "tablespoon",
        "teaspoon",
        "unit",
        "suppository",
      ],
      money_assignment_method: ["import", "rule", "llm", "manual"],
      money_category_kind: ["canonical", "custom"],
      money_line_status: ["final", "returned", "cancelled"],
      money_rule_kind: [
        "direct",
        "mcc_map",
        "llm_categorization",
        "fallback_uncategorized",
      ],
      money_transaction_status: ["posted", "pending", "cancelled"],
      money_transaction_type: [
        "expense",
        "income",
        "transfer",
        "refund",
        "fee",
        "adjustment",
      ],
      record_status: [
        "draft",
        "ocr_processing",
        "ocr_failed",
        "ocr_review",
        "structuring",
        "structure_review",
        "processing",
        "active",
        "removed",
      ],
      record_type: [
        "lab",
        "visit",
        "imaging",
        "prescription",
        "vaccination",
        "vet",
        "other",
        "procedure",
      ],
    },
  },
} as const

