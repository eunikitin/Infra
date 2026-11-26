package litellm

import (
	"cmp"
	"encoding/json"
	"fmt"
	"net/http"
	"slices"

	"github.com/hashicorp/terraform-plugin-sdk/v2/helper/schema"
	"github.com/hashicorp/terraform-plugin-sdk/v2/helper/validation"
)

type routingGroup struct {
	Name            string         `json:"group_name"`
	Strategy        string         `json:"routing_strategy"`
	Models          []string       `json:"models"`
	ModelPriorities map[string]int `json:"model_priorities"`
}

type routingGroupsSettings struct {
	Groups []routingGroup `json:"routing_groups"`
}

func resourceLiteLLMRoutingGroups() *schema.Resource {
	return &schema.Resource{
		Create: writeRoutingGroups,
		Read:   readRoutingGroups,
		Update: writeRoutingGroups,
		Delete: deleteRoutingGroups,
		Schema: map[string]*schema.Schema{
			"groups": {
				Type:     schema.TypeList,
				Required: true,
				Elem: &schema.Resource{Schema: map[string]*schema.Schema{
					"group_name": {Type: schema.TypeString, Required: true},
					"routing_strategy": {
						Type:         schema.TypeString,
						Required:     true,
						ValidateFunc: validation.StringInSlice([]string{"priority"}, false),
					},
					"model_priorities": {
						Type:     schema.TypeMap,
						Required: true,
						Elem:     &schema.Schema{Type: schema.TypeInt},
					},
				}},
			},
		},
	}
}

func readRoutingGroups(d *schema.ResourceData, meta interface{}) error {
	response, err := MakeRequest(meta.(*Client), http.MethodGet, "/router/settings", nil)
	if err != nil {
		return err
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		return fmt.Errorf("reading LiteLLM routing groups: HTTP %d", response.StatusCode)
	}
	var settings struct {
		CurrentValues *routingGroupsSettings `json:"current_values"`
	}
	if err := json.NewDecoder(response.Body).Decode(&settings); err != nil {
		return fmt.Errorf("decoding LiteLLM routing groups: %w", err)
	}
	if settings.CurrentValues == nil {
		return fmt.Errorf("LiteLLM router settings did not include current values")
	}
	groups := make([]map[string]interface{}, 0, len(settings.CurrentValues.Groups))
	for _, group := range settings.CurrentValues.Groups {
		groups = append(groups, map[string]interface{}{
			"group_name": group.Name, "routing_strategy": group.Strategy, "model_priorities": group.ModelPriorities,
		})
	}
	return d.Set("groups", groups)
}

func writeRoutingGroups(d *schema.ResourceData, meta interface{}) error {
	configured := d.Get("groups").([]interface{})
	groups := make([]routingGroup, 0, len(configured))
	for _, entry := range configured {
		values := entry.(map[string]interface{})
		group := routingGroup{
			Name:            values["group_name"].(string),
			Strategy:        values["routing_strategy"].(string),
			ModelPriorities: make(map[string]int),
		}
		for model, priority := range values["model_priorities"].(map[string]interface{}) {
			group.Models = append(group.Models, model)
			group.ModelPriorities[model] = priority.(int)
		}
		slices.SortFunc(group.Models, func(a, b string) int {
			if byPriority := cmp.Compare(group.ModelPriorities[a], group.ModelPriorities[b]); byPriority != 0 {
				return byPriority
			}
			return cmp.Compare(a, b)
		})
		groups = append(groups, group)
	}
	if err := updateRoutingGroups(meta.(*Client), groups); err != nil {
		return err
	}
	d.SetId("routing_groups")
	return readRoutingGroups(d, meta)
}

func deleteRoutingGroups(d *schema.ResourceData, meta interface{}) error {
	if err := updateRoutingGroups(meta.(*Client), []routingGroup{}); err != nil {
		return err
	}
	d.SetId("")
	return nil
}

func updateRoutingGroups(client *Client, groups []routingGroup) error {
	payload := map[string]routingGroupsSettings{"router_settings": {Groups: groups}}
	response, err := MakeRequest(client, http.MethodPost, "/config/update", payload)
	if err != nil {
		return err
	}
	defer response.Body.Close()
	return handleResponse(response, "updating LiteLLM routing groups")
}
