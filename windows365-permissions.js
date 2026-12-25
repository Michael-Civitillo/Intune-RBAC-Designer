// Windows 365 custom role permissions. Category names, permission names and descriptions are
// Microsoft's own wording.
// Source: https://learn.microsoft.com/windows-365/enterprise/role-based-access
// Last synced: 2026-12-25 (Learn page revision of 2026-11-11).
//
// Windows 365 custom roles are made in the Intune admin center too, but they are a separate kind
// of role: their permissions can't be mixed with Intune's, and Microsoft Graph keeps them apart.
//
// `label` is Microsoft's category name. `category` puts the service in front of it, because both
// lists have a "Roles". `resource` is what Graph calls the category: the full ID of a permission
// is Microsoft.CloudPC/<resource>/<action>. It is left out where Microsoft's documentation gives
// no way to tell; the app learns it from the tenant instead (see learnWindows365Ids).
const WINDOWS_365_DATE = '2026-11-11';

const WINDOWS_365_PERMISSIONS = [
  {
    category: "Windows 365: ActionStatus", label: "ActionStatus", resource: "ActionStatus",
    permissions: [
      { action: "Read", description: "Read the Cloud PC Action Status reports." }
    ]
  },
  {
    category: "Windows 365: AdminHighlights", label: "AdminHighlights", resource: "AdminHighlights",
    permissions: [
      { action: "Operate", description: "Retrieve actions that have been taken to manage admin highlights and the properties of admin highlights." }
    ]
  },
  {
    category: "Windows 365: AuditData", label: "AuditData", resource: "AuditData",
    permissions: [
      { action: "Read", description: "Read the audit logs of Cloud PC resources in your tenant." }
    ]
  },
  {
    category: "Windows 365: Azure Network Connections", label: "Azure Network Connections", resource: "OnPremisesConnections",
    permissions: [
      { action: "Create", description: "Create an on-premises connection for provisioning Cloud PCs. Subscription owner or user access administrator Azure role is also required to create an on-premises connection." },
      { action: "Delete", description: "Delete a specific on-premises connection. Reminder: You can't delete a connection in use. Subscription owner or user access administrator Azure role is also required to delete an on-premises connection." },
      { action: "Read", description: "Read the properties of on-premises connections." },
      { action: "RunHealthChecks", description: "Run health checks on a specific on-premises connection. Subscription owner or user access administrator Azure role is also required to run health checks." },
      { action: "Update", description: "Update the properties of a specific on-premises connection. Subscription owner or user access administrator Azure role is also required to update an on-premises connection." },
      { action: "UpdateAdDomainPassword", description: "Update Active Directory domain password of a specific on-premises connection." }
    ]
  },
  {
    category: "Windows 365: BulkActions", label: "BulkActions", resource: "BulkActions",
    permissions: [
      { action: "Read", description: "Read the properties of Cloud PC Bulk Actions." },
      { action: "Write", description: "Create a new Cloud PC bulk action." }
    ]
  },
  {
    category: "Windows 365: CloudApps", label: "CloudApps", resource: "CloudApps",
    permissions: [
      { action: "Create", description: "Create a new cloud app." },
      { action: "Delete", description: "Delete a cloud app." },
      { action: "Publish", description: "Publish a cloud app." },
      { action: "Read", description: "Read the properties of a cloud app or a discovered app." },
      { action: "Reset", description: "Reset a cloud app." },
      { action: "Unpublish", description: "Unpublish a cloud app." },
      { action: "Update", description: "Update the properties of a cloud app." }
    ]
  },
  {
    category: "Windows 365: CloudPCs", label: "CloudPCs", resource: "CloudPCs",
    permissions: [
      { action: "ChangeUserAccountType", description: "Change user account type between local administrator and standard user of a Cloud PC in your tenant." },
      { action: "CheckAgentStatus", description: "Trigger agent status checks for Cloud PCs in your tenant." },
      { action: "CreateSnapshot", description: "Manually create snapshot for Cloud PCs in your tenant." },
      { action: "Deprovision", description: "Deprovision Cloud PCs in your tenant." },
      { action: "DisasterRecoveryFailback", description: "Deactivate cross region disaster recovery for Cloud PCs in your tenant." },
      { action: "DisasterRecoveryFailover", description: "Activate cross region disaster recovery for Cloud PCs in your tenant." },
      { action: "EndGracePeriod", description: "End grace period for Cloud PCs in your tenant." },
      { action: "GetCloudPcLaunchInfo", description: "Get CloudPC Launch information in your tenant." },
      { action: "ModifyDiskEncryptionType", description: "Modify Cloud PCs disk encryption type in your tenant." },
      { action: "PlaceUnderReview", description: "Set Cloud PCs under review in your tenant." },
      { action: "PowerOff", description: "Power off Cloud PCs in your tenant." },
      { action: "PowerOn", description: "Power on Cloud PCs in your tenant." },
      { action: "Provision", description: "Provision Cloud PCs in your tenant." },
      { action: "Read", description: "Read the properties of Cloud PCs in your tenant." },
      { action: "Reboot", description: "Reboot Cloud PCs in your tenant." },
      { action: "ReinstallAgent", description: "Reinstall agent for Cloud PCs in your tenant." },
      { action: "Relocate", description: "Move Cloud PCs in your tenant." },
      { action: "Rename", description: "Rename Cloud PCs in your tenant." },
      { action: "Reprovision", description: "Reprovision Cloud PCs in your tenant." },
      { action: "Resize", description: "Resize Cloud PCs in your tenant." },
      { action: "Restore", description: "Restore Cloud PCs in your tenant." },
      { action: "RetrieveAgentStatus", description: "Retrieve agent status for Cloud PCs in your tenant." },
      { action: "RetryPartnerAgentInstallation", description: "Attempt to re-install party partner agents in a Cloud PC which were failed to install." },
      { action: "SetDeviceName", description: "Set the actual device name of Cloud PCs in your tenant." },
      { action: "Start", description: "Start Cloud PCs in your tenant." },
      { action: "Stop", description: "Stop Cloud PCs in your tenant." },
      { action: "Troubleshoot", description: "Troubleshoot Cloud PCs in your tenant." }
    ]
  },
  {
    category: "Windows 365: CloudPCUserSettingsPersistence", label: "CloudPCUserSettingsPersistence", resource: "CloudPCUserSettingsPersistence",
    permissions: [
      { action: "Delete", description: "Delete the saved user storage linked to a Cloud PC's provisioning policy." },
      { action: "Read", description: "Read the Cloud PC user experience sync storage, including total and used storage, and individual user storage allocations." },
      { action: "Update", description: "Update the Cloud PC user experience sync configuration, including auto cleanup settings and dynamic sizing." }
    ]
  },
  {
    category: "Windows 365: CrossRegionDisasterRecovery", label: "CrossRegionDisasterRecovery", resource: "CrossRegionDisasterRecovery",
    permissions: [
      { action: "Read", description: "Read the Windows 365 Cloud PC Cross Region Disaster Recovery reports." }
    ]
  },
  {
    category: "Windows 365: Device Images", label: "Device Images", resource: "DeviceImages",
    permissions: [
      { action: "Create", description: "Upload a custom OS image that you can later provision on Cloud PCs." },
      { action: "Delete", description: "Delete an OS image from Cloud PC." },
      { action: "Read", description: "Read the properties of Cloud PC device images." },
      { action: "Update", description: "Updates the properties of a Cloud PC device image. Currently, only the scopeIds property can be modified using the PATCH method." }
    ]
  },
  {
    category: "Windows 365: DeviceRecommendation", label: "DeviceRecommendation", resource: "DeviceRecommendation",
    permissions: [
      { action: "Read", description: "Read CloudPCs device recommendation related reports." }
    ]
  },
  {
    category: "Windows 365: External Partner Settings", label: "External Partner Settings", resource: "ExternalPartnerSettings",
    permissions: [
      { action: "Create", description: "Create a new Cloud PC external partner setting." },
      { action: "Read", description: "Read the properties of a Cloud PC external partner setting." },
      { action: "Update", description: "Update the properties of a Cloud PC external partner setting." }
    ]
  },
  {
    category: "Windows 365: FrontLineServicePlans", label: "FrontLineServicePlans", resource: "FrontLineServicePlans",
    permissions: [
      { action: "Read", description: "Read the properties of Cloud PC Front Line Service Plans." }
    ]
  },
  {
    category: "Windows 365: FrontlineReports", label: "FrontlineReports", resource: "FrontlineReports",
    permissions: [
      { action: "Read", description: "Read the Windows 365 Cloud PC Frontline reports." }
    ]
  },
  {
    category: "Windows 365: InaccessibleReports", label: "InaccessibleReports", resource: "InaccessibleReports",
    permissions: [
      { action: "Read", description: "Read the inaccessible Cloud PCs reports." }
    ]
  },
  {
    category: "Windows 365: MaintenanceWindows", label: "MaintenanceWindows", resource: "MaintenanceWindows",
    permissions: [
      { action: "Assign", description: "Assign a Cloud PC maintenance window to user groups." },
      { action: "Create", description: "Create a new Cloud PC maintenance window." },
      { action: "Delete", description: "Delete a Cloud PC maintenance window. You can't delete a maintenance window that's in use." },
      { action: "Read", description: "Read the properties of a Cloud PC maintenance window." },
      { action: "Update", description: "Update the properties of a Cloud PC maintenance window." }
    ]
  },
  {
    category: "Windows 365: ManagedLicenses", label: "ManagedLicenses", resource: "ManagedLicenses",
    permissions: [
      { action: "Read", description: "Read the properties of the Windows365 managed service plans." }
    ]
  },
  {
    category: "Windows 365: Organization Settings", label: "Organization Settings", resource: "OrganizationSettings",
    permissions: [
      { action: "Read", description: "Read the properties of Cloud PC organization settings." },
      { action: "Update", description: "Update the properties of Cloud PC organization settings." }
    ]
  },
  {
    category: "Windows 365: PerformanceReports", label: "PerformanceReports", resource: "PerformanceReports",
    permissions: [
      { action: "Read", description: "Read the Windows 365 Cloud PC remote connections related reports." }
    ]
  },
  {
    category: "Windows 365: Provisioning Policies", label: "Provisioning Policies", resource: "ProvisioningPolicies",
    permissions: [
      { action: "Apply", description: "Apply current provisioning policy config to Cloud PCs in your tenant." },
      { action: "Assign", description: "Assign a Cloud PC provisioning policy to user groups." },
      { action: "Create", description: "Create a new Cloud PC provisioning policy." },
      { action: "Delete", description: "Delete a Cloud PC provisioning policy. You can't delete a policy that's in use." },
      { action: "Read", description: "Read the properties of a Cloud PC provisioning policy." },
      { action: "Retry", description: "Retry the provisioning operation for Cloud PCs that failed." },
      { action: "Update", description: "Update the properties of a Cloud PC provisioning policy." }
    ]
  },
  {
    category: "Windows 365: Provisioning Policies (Agents)", label: "Provisioning Policies (Agents)",
    permissions: [
      { action: "Create", description: "Create a new Cloud PC pool." },
      { action: "Delete", description: "Delete a Cloud PC pool." },
      { action: "Read", description: "Read the properties of a Cloud PC pool." },
      { action: "Update", description: "Update the properties of a Cloud PC pool." }
    ]
  },
  {
    category: "Windows 365: Role Assignments", label: "Role Assignments", resource: "RoleAssignments",
    permissions: [
      { action: "Create", description: "Create a new Cloud PC role assignment." },
      { action: "Delete", description: "Delete a specific Cloud PC role assignment." },
      { action: "Update", description: "Update the properties of a specific Cloud PC role assignment." }
    ]
  },
  {
    category: "Windows 365: Roles", label: "Roles", resource: "Roles",
    permissions: [
      { action: "Create", description: "Create role for Cloud PC. Create operations can be performed on a Cloud PC resource (or entity)." },
      { action: "Delete", description: "Delete role for Cloud PC. Delete operations can be performed on a Cloud PC resource (or entity)." },
      { action: "Read", description: "View permissions, role definitions, and role assignments for Cloud PC role. View operation or action that can be performed on a Cloud PC resource (or entity)." },
      { action: "Update", description: "Update role for Cloud PC. Update operations can be performed on a Cloud PC resource (or entity)." }
    ]
  },
  {
    category: "Windows 365: ServicePlan", label: "ServicePlan", resource: "ServicePlan",
    permissions: [
      { action: "Read", description: "Read the service plans of Cloud PC." }
    ]
  },
  {
    category: "Windows 365: Settings", label: "Settings", resource: "Settings",
    permissions: [
      { action: "Assign", description: "Assign a Cloud PC settings profile to Entra groups." },
      { action: "Create", description: "Create a new Cloud PC settings profile." },
      { action: "Delete", description: "Delete a Cloud PC settings profile." },
      { action: "Read", description: "Read the properties of a Cloud PC settings profile." },
      { action: "Update", description: "Update the properties of a Cloud PC settings profile." }
    ]
  },
  {
    category: "Windows 365: SharedUseLicenseUsageReports", label: "SharedUseLicenseUsageReports", resource: "SharedUseLicenseUsageReports",
    permissions: [
      { action: "Read", description: "Read the Windows 365 Cloud PC Shared use license usage related reports." }
    ]
  },
  {
    category: "Windows 365: SharedUseServicePlans", label: "SharedUseServicePlans", resource: "SharedUseServicePlans",
    permissions: [
      { action: "Read", description: "Read the properties of Cloud PC Shared Use Service Plans." }
    ]
  },
  {
    category: "Windows 365: Snapshot", label: "Snapshot", resource: "Snapshot",
    permissions: [
      { action: "Import", description: "Import the snapshot taken from azure virtual machine." },
      { action: "PurgeImportedSnapshot", description: "Delete the customer imported snapshots for Cloud PC provisioning. Note that having this permission only allows deleting imported snapshots." },
      { action: "Read", description: "Read the Snapshot of Cloud PC." },
      { action: "Share", description: "Share the Snapshot of Cloud PC." }
    ]
  },
  {
    category: "Windows 365: Supported Region", label: "Supported Region", resource: "SupportedRegion",
    permissions: [
      { action: "Read", description: "Read the supported regions of Cloud PC." }
    ]
  },
  {
    category: "Windows 365: User Settings", label: "User Settings", resource: "UserSettings",
    permissions: [
      { action: "Assign", description: "Assign a Cloud PC user setting to user groups." },
      { action: "Create", description: "Create a new Cloud PC user setting." },
      { action: "Delete", description: "Delete a Cloud PC user setting." },
      { action: "Read", description: "Read the properties of a Cloud PC user setting." },
      { action: "Update", description: "Update the properties of a Cloud PC user setting." }
    ]
  },
  {
    category: "Windows 365: Webhooks", label: "Webhooks", resource: "Webhooks",
    permissions: [
      { action: "Create", description: "Create a webhook subscription for Microsoft Power Platform." },
      { action: "Delete", description: "Delete a webhook subscription for Microsoft Power Platform." }
    ]
  }
];
