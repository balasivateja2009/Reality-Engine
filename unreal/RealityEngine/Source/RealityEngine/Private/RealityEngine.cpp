#include "RealityEngine.h"
#include "Modules/ModuleManager.h"
#include "Player/REResearcherPawn.h"
#include "UI/RERuntimeHUDWidget.h"
#include "UI/REStartupMenuWidget.h"
#include "Core/REWorldManagerSubsystem.h"
#include "World/REProceduralEnvironmentActor.h"
#include "Blueprint/UserWidget.h"
#include "EngineUtils.h"
#include "GameFramework/PlayerController.h"

DEFINE_LOG_CATEGORY(LogRealityEngine);
IMPLEMENT_PRIMARY_GAME_MODULE(FDefaultGameModuleImpl, RealityEngine, "RealityEngine");

ARERealityGameMode::ARERealityGameMode() { DefaultPawnClass = AREResearcherPawn::StaticClass(); }

void ARERealityGameMode::BeginPlay()
{
    Super::BeginPlay();
    UWorld* World = GetWorld();
    if (!TActorIterator<AREProceduralEnvironmentActor>(World))
        World->SpawnActor<AREProceduralEnvironmentActor>();

    if (APlayerController* PC = World->GetFirstPlayerController())
    {
        HUD = CreateWidget<URERuntimeHUDWidget>(PC, URERuntimeHUDWidget::StaticClass());
        StartupMenu = CreateWidget<UREStartupMenuWidget>(PC, UREStartupMenuWidget::StaticClass());
        if (HUD) HUD->AddToViewport(0);
        if (StartupMenu)
        {
            StartupMenu->OnEnterWorld.BindWeakLambda(this, [this](const FString& TemplateName)
            {
                if (auto* Manager = GetWorld()->GetSubsystem<UREWorldManagerSubsystem>()) Manager->OpenTemplate(TemplateName);
                StartupMenu = nullptr;
                RestoreWorldInput();
            });
            StartupMenu->AddToViewport(10);
            FInputModeGameAndUI Mode;
            Mode.SetHideCursorDuringCapture(false);
            PC->SetInputMode(Mode);
            PC->bShowMouseCursor = true;
            PC->SetIgnoreLookInput(true);
            PC->SetIgnoreMoveInput(true);
        }
    }
}

void ARERealityGameMode::RestoreWorldInput()
{
    if (auto* PC = GetWorld()->GetFirstPlayerController())
    {
        PC->SetInputMode(FInputModeGameOnly());
        PC->bShowMouseCursor = false;
        PC->ResetIgnoreLookInput();
        PC->ResetIgnoreMoveInput();
    }
}

void ARERealityGameMode::ToggleTools()
{
    if (StartupMenu || !HUD) return;
    bToolsOpen = !bToolsOpen;
    HUD->SetToolsOpen(bToolsOpen);
    if (!bToolsOpen) { RestoreWorldInput(); return; }
    if (auto* PC = GetWorld()->GetFirstPlayerController())
    {
        FInputModeGameAndUI Mode;
        Mode.SetHideCursorDuringCapture(false);
        PC->SetInputMode(Mode);
        PC->bShowMouseCursor = true;
        PC->SetIgnoreLookInput(true);
        PC->SetIgnoreMoveInput(true);
    }
}
