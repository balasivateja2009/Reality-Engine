#pragma once
#include "CoreMinimal.h"
#include "GameFramework/GameModeBase.h"
#include "RealityEngine.generated.h"

DECLARE_LOG_CATEGORY_EXTERN(LogRealityEngine, Log, All);

class URERuntimeHUDWidget;
class UREStartupMenuWidget;

UCLASS()
class REALITYENGINE_API ARERealityGameMode : public AGameModeBase
{
    GENERATED_BODY()
public:
    ARERealityGameMode();
    virtual void BeginPlay() override;
    void ToggleTools();
private:
    UPROPERTY() TObjectPtr<URERuntimeHUDWidget> HUD;
    UPROPERTY() TObjectPtr<UREStartupMenuWidget> StartupMenu;
    bool bToolsOpen = false;
    void RestoreWorldInput();
};
